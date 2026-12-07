//! Cuts the standard library (see `crates/nme-stdlib`) and leaves two files for
//! `src/stdlib.rs`: the core it compiles in, and the names of the rest.

use std::{env, fs, path::PathBuf};

fn main() {
    let out = PathBuf::from(env::var_os("OUT_DIR").expect("cargo sets OUT_DIR"));
    let split = nme_stdlib::split();
    fs::write(out.join("stdlib-core.bin"), &split.core).expect("write the core");
    let groups: Vec<String> = split
        .rest
        .keys()
        .map(|group| format!("{group:?}"))
        .collect();
    fs::write(
        out.join("stdlib-index.rs"),
        format!(
            "/// The cut this engine was built with; the rest is published under this name.\n\
             pub const REST_ID: &str = {:?};\n\
             /// Every top-level name the rest holds, sorted.\n\
             pub const REST_GROUPS: &[&str] = &[{}];\n",
            split.id,
            groups.join(", ")
        ),
    )
    .expect("write the index");
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=../nme-stdlib/core.txt");
}
