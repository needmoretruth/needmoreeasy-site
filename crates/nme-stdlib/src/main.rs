//! Writes the rest of the standard library where the site publishes it.
//!
//!     cargo run --release -p nme-stdlib -- site/assets/stdlib
//!
//! Each top-level module becomes `<dir>/<id>/<name>.bin`, where `<id>` is the
//! name of this exact cut (see the library). Folders of earlier cuts are
//! removed, so the published site carries one set only. The id is printed.

use std::{env, fs, path::PathBuf, process::ExitCode};

fn main() -> ExitCode {
    let Some(dir) = env::args_os().nth(1).map(PathBuf::from) else {
        eprintln!("usage: nme-stdlib <output-dir>");
        return ExitCode::FAILURE;
    };
    let split = nme_stdlib::split();
    if let Err(error) = write(&dir, &split) {
        eprintln!("nme-stdlib: {error}");
        return ExitCode::FAILURE;
    }
    let rest: usize = split.rest.values().map(Vec::len).sum();
    println!(
        "nme-stdlib: core {} KB in the engine, rest {} KB in {} files under {}/{}",
        split.core.len() / 1024,
        rest / 1024,
        split.rest.len(),
        dir.display(),
        split.id
    );
    ExitCode::SUCCESS
}

fn write(dir: &std::path::Path, split: &nme_stdlib::Split) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if entry.file_type()?.is_dir() && entry.file_name() != split.id.as_str() {
            fs::remove_dir_all(entry.path())?;
        }
    }
    let here = dir.join(&split.id);
    fs::create_dir_all(&here)?;
    for (group, bytes) in &split.rest {
        fs::write(here.join(format!("{group}.bin")), bytes)?;
    }
    Ok(())
}
