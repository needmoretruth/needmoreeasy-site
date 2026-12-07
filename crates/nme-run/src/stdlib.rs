//! The Python standard library as the engine carries it: the modules NME
//! programs use are compiled in, and every other module is fetched from the
//! site the first time a program imports it.
//!
//! The cut is made by `crates/nme-stdlib` (see `build.rs`). Before it, the
//! whole library was compiled in: 7.8 MB of an 11.4 MB engine that a phone had
//! to download and compile before Run worked, for programs that touch a few
//! dozen modules.
//!
//! How an import of a fetched module goes:
//! 1. Python's own importers look first, exactly as before. The core and every
//!    part fetched earlier in this worker are frozen modules to them, so after
//!    the first fetch nothing differs from the old engine at all.
//! 2. The prelude adds one importer after them. It asks [`find`], which answers
//!    `None` straight away for a name the standard library never had, so that
//!    import fails with the same `ModuleNotFoundError` as before.
//! 3. For a name the rest does hold, [`find`] fetches that top-level part once,
//!    synchronously (the worker is allowed to block), and keeps it for the
//!    life of the worker.
//!
//! A part that cannot be fetched is reported as an `ImportError` that says
//! so, never as a module that does not exist.

use std::cell::RefCell;

use rustpython_vm::frozen::{FrozenLib, FrozenModule};
use wasm_bindgen::prelude::wasm_bindgen;

include!(concat!(env!("OUT_DIR"), "/stdlib-index.rs"));

/// The core, in the same encoding `rustpython-pylib` uses.
static CORE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/stdlib-core.bin"));

#[wasm_bindgen]
extern "C" {
    /// Fetches `<REST_ID>/<name>.bin` from the site and returns its bytes, or
    /// no bytes when it could not. Blocks until it has an answer.
    #[wasm_bindgen(js_namespace = nmeHost, js_name = loadStdlib)]
    fn host_load(file: &str) -> Vec<u8>;
}

/// A part of the library this worker has fetched, kept for as long as it lives.
type Fetched = (&'static str, &'static FrozenLib<[u8]>);

thread_local! {
    /// The parts fetched so far, by top-level name. They are kept for the life
    /// of the worker: every run builds a new interpreter, and each of those
    /// gets them as ordinary frozen modules.
    static FETCHED: RefCell<Vec<Fetched>> =
        const { RefCell::new(Vec::new()) };
}

/// Hands the core and every part fetched so far to a new interpreter.
pub fn add_to(vm: &mut rustpython_vm::VirtualMachine) {
    vm.add_frozen(FrozenLib::from_ref(CORE));
    FETCHED.with(|fetched| {
        for (_, part) in fetched.borrow().iter() {
            vm.add_frozen(*part);
        }
    });
}

/// What [`find`] knows about a module name.
pub enum Found {
    /// The standard library has no such module; let the import fail as usual.
    NotOurs,
    /// The module, from a part that is here now.
    Module(FrozenModule),
    /// The part that holds it could not be fetched.
    Unreachable,
}

/// Looks a module up in the rest, fetching its part on first use.
pub fn find(name: &str) -> Found {
    let top = name.split('.').next().unwrap_or(name);
    let Ok(at) = REST_GROUPS.binary_search(&top) else {
        return Found::NotOurs;
    };
    let Some(part) = part(REST_GROUPS[at]) else {
        return Found::Unreachable;
    };
    part.decode()
        .find(|(module, _)| *module == name)
        .map_or(Found::NotOurs, |(_, module)| Found::Module(module))
}

/// The part named `group`, fetched now if this worker has not got it yet.
fn part(group: &'static str) -> Option<&'static FrozenLib<[u8]>> {
    if let Some(part) = FETCHED.with(|fetched| {
        fetched
            .borrow()
            .iter()
            .find(|(name, _)| *name == group)
            .map(|(_, part)| *part)
    }) {
        return Some(part);
    }
    let bytes = host_load(&format!("{REST_ID}/{group}.bin"));
    if !well_formed(&bytes) {
        return None;
    }
    // Kept until the worker ends, which is what `add_frozen` needs: the
    // interpreter holds on to the names and code it is given.
    let part: &'static FrozenLib<[u8]> = FrozenLib::from_ref(Box::leak(bytes.into_boxed_slice()));
    FETCHED.with(|fetched| fetched.borrow_mut().push((group, part)));
    Some(part)
}

/// Whether `bytes` is a whole library in `FrozenLib`'s layout. Reading one
/// that is not would stop the engine, so a cut-off download or an error page
/// is turned away here instead.
fn well_formed(bytes: &[u8]) -> bool {
    fn take<'a>(rest: &mut &'a [u8], n: usize) -> Option<&'a [u8]> {
        if rest.len() < n {
            return None;
        }
        let (head, tail) = rest.split_at(n);
        *rest = tail;
        Some(head)
    }
    fn length(rest: &mut &[u8]) -> Option<usize> {
        let raw: [u8; 4] = take(rest, 4)?.try_into().ok()?;
        usize::try_from(u32::from_le_bytes(raw)).ok()
    }
    let mut rest = bytes;
    let Some(count) = length(&mut rest) else {
        return false;
    };
    for _ in 0..count {
        let Some(name) = length(&mut rest).and_then(|n| take(&mut rest, n)) else {
            return false;
        };
        if std::str::from_utf8(name).is_err() {
            return false;
        }
        if length(&mut rest).and_then(|n| take(&mut rest, n)).is_none()
            || take(&mut rest, 1).is_none()
        {
            return false;
        }
    }
    rest.is_empty()
}
