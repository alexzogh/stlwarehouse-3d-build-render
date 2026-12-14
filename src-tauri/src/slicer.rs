//! Launch only supported slicers with a locally generated 3MF document.
#[cfg(any(windows, test))]
use std::path::Path;
#[cfg(any(windows, target_os = "macos", test))]
use std::path::PathBuf;
use std::{io::Write, process::Command};

pub(crate) fn open(slicer: &str, bytes: &[u8]) -> Result<String, String> {
    let unavailable = || format!("{slicer} unavailable. Export a 3MF and open it manually.");
    let mut command = launch_command(slicer).ok_or_else(unavailable)?;
    let mut output = tempfile::Builder::new()
        .prefix("studio-")
        .suffix(".3mf")
        .tempfile()
        .map_err(|error| error.to_string())?;
    output.write_all(bytes).map_err(|error| error.to_string())?;
    let path = output.into_temp_path();
    command.arg(&path);
    #[cfg(target_os = "macos")]
    {
        // Wait for LaunchServices to accept the document. A successful spawn
        // alone would also report success when the slicer is unavailable.
        let result = command.output().map_err(|error| error.to_string())?;
        if !result.status.success() {
            log::warn!(
                "{slicer}: {}",
                String::from_utf8_lossy(&result.stderr).trim()
            );
            return Err(unavailable());
        }
    }
    #[cfg(not(target_os = "macos"))]
    command.spawn().map_err(|error| error.to_string())?;
    // The receiver may read the document after its launcher has returned.
    let path = path.keep().map_err(|error| error.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[cfg(windows)]
fn launch_command(slicer: &str) -> Option<Command> {
    let programs = std::env::var_os("ProgramFiles")?;
    Some(Command::new(windows_slicer_path(
        Path::new(&programs),
        slicer,
    )?))
}

#[cfg(target_os = "macos")]
fn launch_command(slicer: &str) -> Option<Command> {
    let system = PathBuf::from("/Applications");
    let user = dirs::home_dir().map(|home| home.join("Applications"));
    macos_slicer_command(slicer, std::iter::once(system).chain(user))
}

#[cfg(target_os = "macos")]
fn macos_slicer_command(slicer: &str, roots: impl IntoIterator<Item = PathBuf>) -> Option<Command> {
    let (bundle, names): (_, &[_]) = match slicer {
        "OrcaSlicer" => ("com.orcaslicer.OrcaSlicer", &["OrcaSlicer.app"]),
        "Bambu Studio" => (
            "com.bambulab.bambu-studio",
            &["BambuStudio.app", "Bambu Studio.app"],
        ),
        "PrusaSlicer" => (
            "com.prusa3d.slic3r/",
            &["PrusaSlicer.app", "Original Prusa Drivers/PrusaSlicer.app"],
        ),
        "Cura" => (
            "nl.ultimaker.cura",
            &["UltiMaker Cura.app", "Ultimaker Cura.app", "Cura.app"],
        ),
        _ => return None,
    };
    // Prefer normal installations when development copies share a bundle ID.
    // LaunchServices can still resolve applications in other locations.
    let installed = roots
        .into_iter()
        .flat_map(|root| names.iter().map(move |name| root.join(name)))
        .find(|path| path.join("Contents/Info.plist").is_file());
    let mut command = Command::new("/usr/bin/open");
    if let Some(path) = installed {
        command.arg("-a").arg(path);
    } else {
        command.args(["-b", bundle]);
    }
    command.arg("--");
    Some(command)
}

#[cfg(not(any(windows, target_os = "macos")))]
fn launch_command(_slicer: &str) -> Option<Command> {
    None
}

#[cfg(any(windows, test))]
fn windows_slicer_path(programs: &Path, slicer: &str) -> Option<PathBuf> {
    let relative = match slicer {
        "OrcaSlicer" => "OrcaSlicer/orca-slicer.exe",
        "Bambu Studio" => "Bambu Studio/bambu-studio.exe",
        "PrusaSlicer" => "Prusa3D/PrusaSlicer/prusa-slicer.exe",
        "Cura" => "UltiMaker Cura/UltiMaker-Cura.exe",
        _ => return None,
    };
    let path = programs.join(relative);
    if path.is_file() {
        return Some(path);
    }
    if slicer != "Cura" {
        return None;
    }
    // Versioned installations coexist. Sort numerically so 5.10 wins over 5.9.
    std::fs::read_dir(programs)
        .ok()?
        .flatten()
        .filter_map(|entry| {
            let name = entry.file_name().to_str()?.to_ascii_lowercase();
            let suffix = name.strip_prefix("ultimaker cura ")?;
            let parts = suffix
                .split('.')
                .map(str::parse::<u32>)
                .collect::<Result<Vec<_>, _>>()
                .ok()?;
            let exe = entry.path().join("Ultimaker-Cura.exe");
            exe.is_file().then_some((parts, exe))
        })
        .max_by_key(|(version, _)| version.clone())
        .map(|(_, exe)| exe)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn cura_detects_latest_complete_version() {
        let dir = tempfile::tempdir().unwrap();
        for version in ["5.9", "5.10", "6.0", "testing"] {
            let folder = dir.path().join(format!("Ultimaker Cura {version}"));
            fs::create_dir(&folder).unwrap();
            if version != "6.0" {
                fs::write(folder.join("Ultimaker-Cura.exe"), []).unwrap();
            }
        }
        assert_eq!(
            windows_slicer_path(dir.path(), "Cura"),
            Some(dir.path().join("Ultimaker Cura 5.10/Ultimaker-Cura.exe"))
        );
        assert_eq!(windows_slicer_path(dir.path(), "unsupported"), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_launch_uses_the_selected_bundle() {
        let command = macos_slicer_command("OrcaSlicer", []).unwrap();
        assert_eq!(command.get_program(), "/usr/bin/open");
        assert_eq!(
            command.get_args().collect::<Vec<_>>(),
            ["-b", "com.orcaslicer.OrcaSlicer", "--"]
        );
        let prusa = macos_slicer_command("PrusaSlicer", []).unwrap();
        assert_eq!(
            prusa.get_args().collect::<Vec<_>>(),
            ["-b", "com.prusa3d.slic3r/", "--"]
        );
        assert!(macos_slicer_command("unsupported", []).is_none());

        let root = tempfile::tempdir().unwrap();
        let installed = root.path().join("OrcaSlicer.app");
        fs::create_dir_all(installed.join("Contents")).unwrap();
        fs::write(installed.join("Contents/Info.plist"), []).unwrap();
        let command = macos_slicer_command("OrcaSlicer", [root.path().into()]).unwrap();
        assert_eq!(
            command.get_args().collect::<Vec<_>>(),
            [
                std::ffi::OsStr::new("-a"),
                installed.as_os_str(),
                std::ffi::OsStr::new("--")
            ]
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "Opens installed GUI slicers with a disposable fixture"]
    fn macos_slicer_handoff() {
        let fixture = std::env::var_os("STUDIO_SLICER_FIXTURE").expect("Set a 3MF fixture");
        let selected =
            std::env::var("STUDIO_TEST_SLICERS").expect("Set comma-separated slicer names");
        let bytes = fs::read(fixture).unwrap();
        for name in selected.split(',').map(str::trim) {
            let output = open(name, &bytes).unwrap();
            assert_eq!(fs::read(output).unwrap(), bytes);
            println!("LaunchServices accepted {name}");
        }
    }

    #[cfg(windows)]
    #[test]
    #[ignore = "Requires all four supported Windows desktop slicers"]
    fn installed_slicers() {
        let root = PathBuf::from(std::env::var_os("ProgramFiles").unwrap());
        for name in ["OrcaSlicer", "Bambu Studio", "PrusaSlicer", "Cura"] {
            assert!(windows_slicer_path(&root, name).is_some(), "{name} missing");
        }
    }
}
