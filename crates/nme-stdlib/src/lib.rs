//! # `nme-stdlib` — the standard library, split by what NME programs use
//!
//! ## Intent
//! The playground's engine used to carry the whole frozen `CPython` standard
//! library: 7.8 MB of its 11.4 MB, which a phone downloaded and compiled before
//! Run worked, although every program NME writes touches a few dozen modules.
//! This crate cuts that library in two:
//!
//! * the **core**: the modules listed in `core.txt`, compiled into the engine;
//! * the **rest**: every other module, one file per top-level name (`json`,
//!   `email`, `xml` …), which the engine fetches the first time a program
//!   imports something from it.
//!
//! `import` therefore works for every module it worked for before, and fails
//! the same way for a name that never existed. Only the time of the first
//! import of a rarely used module changes.
//!
//! ## Contract
//! [`split`] is deterministic: the same `rustpython-pylib` and the same list
//! give the same bytes and the same [`Split::id`]. The engine's build script and
//! the command that writes the site's files both call it, and the id names the
//! folder the rest is published in, so an engine can only ever ask for the rest
//! that was cut together with its own core.
//!
//! The bytes are `rustpython_compiler_core::frozen::FrozenLib` encodings, the
//! format `VirtualMachine::add_frozen` reads, holding the very code objects the
//! whole library held.

use std::collections::{BTreeMap, BTreeSet};

use rustpython_compiler_core::frozen::{FrozenLib, FrozenModule};

/// The modules every NME program may need before anything is fetched. See the
/// file itself for how the list was found and how to remake it.
pub const CORE_LIST: &str = include_str!("../core.txt");

/// The standard library, cut in two.
pub struct Split {
    /// The core, to be compiled into the engine.
    pub core: Vec<u8>,
    /// Every other module, by top-level name.
    pub rest: BTreeMap<String, Vec<u8>>,
    /// A name for this exact cut: the folder the rest is published in.
    pub id: String,
}

/// The names `core.txt` lists, without its comments.
#[must_use]
pub fn core_names() -> BTreeSet<&'static str> {
    CORE_LIST
        .lines()
        .map(|line| line.split('#').next().unwrap_or("").trim())
        .filter(|line| !line.is_empty())
        .collect()
}

/// The first part of a dotted module name: `json` for `json.decoder`.
#[must_use]
pub fn top_level(name: &str) -> &str {
    name.split('.').next().unwrap_or(name)
}

/// One frozen module: its name as Python imports it, and its code.
type Entry = (&'static str, FrozenModule<&'static [u8]>);

/// Cuts `rustpython_pylib::FROZEN_STDLIB` in two by `core.txt`.
///
/// # Panics
/// When `core.txt` names a module the standard library does not have: a typo
/// there would otherwise quietly move a module out of the core.
#[must_use]
pub fn split() -> Split {
    let wanted = core_names();
    let mut core: Vec<Entry> = Vec::new();
    let mut rest: BTreeMap<&'static str, Vec<Entry>> = BTreeMap::new();
    let mut found = BTreeSet::new();
    for (name, module) in rustpython_pylib::FROZEN_STDLIB {
        if wanted.contains(name) {
            found.insert(name);
            core.push((name, module));
        } else {
            rest.entry(top_level(name))
                .or_default()
                .push((name, module));
        }
    }
    // The freezing macro lists the modules in a different order each time the
    // library is compiled, and the engine (built in one compilation) and these
    // files (written by another) must agree on the name the bytes hash to.
    core.sort_unstable_by_key(|(name, _)| *name);
    for modules in rest.values_mut() {
        modules.sort_unstable_by_key(|(name, _)| *name);
    }
    let missing: Vec<_> = wanted.difference(&found).collect();
    assert!(
        missing.is_empty(),
        "core.txt names modules the standard library does not have: {missing:?}"
    );

    let core = FrozenLib::encode(core.iter().copied()).bytes;
    let rest: BTreeMap<String, Vec<u8>> = rest
        .into_iter()
        .map(|(group, modules)| {
            (
                group.to_owned(),
                FrozenLib::encode(modules.iter().copied()).bytes,
            )
        })
        .collect();

    let mut hash = Fnv::default();
    hash.write(&core);
    for (group, bytes) in &rest {
        hash.write(group.as_bytes());
        hash.write(bytes);
    }
    Split {
        core,
        rest,
        id: format!("{:016x}", hash.0),
    }
}

/// FNV-1a, 64 bits. A name for a set of files, not a security measure: it only
/// has to change when the bytes change, and be the same on every machine.
struct Fnv(u64);

impl Default for Fnv {
    fn default() -> Self {
        Self(0xcbf2_9ce4_8422_2325)
    }
}

impl Fnv {
    fn write(&mut self, bytes: &[u8]) {
        for byte in bytes {
            self.0 ^= u64::from(*byte);
            self.0 = self.0.wrapping_mul(0x0100_0000_01b3);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_two_parts_hold_every_module_once() {
        let split = split();
        let mut names: Vec<String> = FrozenLib::from_ref(split.core.as_slice())
            .decode()
            .map(|(name, _)| name.to_owned())
            .collect();
        for bytes in split.rest.values() {
            names.extend(
                FrozenLib::from_ref(bytes.as_slice())
                    .decode()
                    .map(|(name, _)| name.to_owned()),
            );
        }
        let whole: Vec<String> = rustpython_pylib::FROZEN_STDLIB
            .decode()
            .map(|(name, _)| name.to_owned())
            .collect();
        names.sort();
        let mut sorted = whole.clone();
        sorted.sort();
        assert_eq!(names, sorted);
    }
}
