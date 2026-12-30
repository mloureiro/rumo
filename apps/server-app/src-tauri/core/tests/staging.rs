use rumo_server_core::updates::archive::{Entry, check_names};

fn entry(name: &str) -> Entry {
    Entry {
        name: name.to_string(),
        link: false,
    }
}

fn link(name: &str) -> Entry {
    Entry {
        name: name.to_string(),
        link: true,
    }
}

#[test]
fn server_app_131_entry_names_that_could_write_outside_the_app_are_refused() {
    let top = "A.app";
    let fine = [
        entry("A.app/"),
        entry("A.app/Contents/x y"),
        link("A.app/l"),
        entry("._A.app"),
    ];
    assert_eq!(check_names(&fine, top), Ok(()));

    for (bad, why) in [
        (vec![entry("A.app/../x")], "plain path"),
        (vec![entry("A.app/./x")], "plain path"),
        (vec![entry("/A.app/x")], "plain path"),
        (vec![entry("A.app//x")], "plain path"),
        (vec![entry("B.app/x")], "outside"),
        (vec![entry("x")], "outside"),
        (vec![entry("A.app\\..\\x")], "characters"),
        (vec![entry("A.app/\u{e9}")], "characters"),
        (vec![entry("A.app/x"), entry("A.app/X")], "twice"),
        (vec![link("A.app/L"), entry("A.app/l/x")], "through a link"),
        (vec![link("A.app"), entry("A.app/x")], "through a link"),
    ] {
        let error = check_names(&bad, top).unwrap_err();
        assert!(error.contains(why), "{bad:?}: {error}");
    }
}

#[cfg(target_os = "macos")]
mod on_a_mac {
    use std::fs;
    use std::io::Write;
    use std::os::unix::fs::symlink;
    use std::path::{Path, PathBuf};
    use std::process::Command;
    use std::sync::atomic::AtomicBool;

    use rumo_server_core::updates::releases::Fetched;
    use rumo_server_core::updates::staging::{Staged, app_name, clean, stage, stage_web};
    use tempfile::TempDir;

    const ID: &str = "dev.mloureiro.rumo-server";
    const MANIFEST: &str = r#"{"part":"server-app","version":"0.0.5","commit":"abc",
        "contract":1,"contractVersion":"1.15.0","schemaVersion":"0007_x","later":true}"#;

    struct Bed {
        dir: TempDir,
    }

    fn run(program: &str, args: &[&std::ffi::OsStr]) {
        assert!(Command::new(program).args(args).status().unwrap().success());
    }

    impl Bed {
        fn new() -> Bed {
            Bed {
                dir: tempfile::tempdir().unwrap(),
            }
        }

        fn app(&self, id: &str, version: &str) -> PathBuf {
            let app = self.dir.path().join("build").join(app_name());
            fs::create_dir_all(app.join("Contents/MacOS")).unwrap();
            fs::create_dir_all(app.join("Contents/Resources")).unwrap();
            fs::copy("/usr/bin/true", app.join("Contents/MacOS/rumo-server")).unwrap();
            fs::write(app.join("Contents/Resources/note"), "one").unwrap();
            fs::write(
                app.join("Contents/Info.plist"),
                format!(
                    "<?xml version=\"1.0\" encoding=\"UTF-8\"?><plist version=\"1.0\"><dict>\
                     <key>CFBundleExecutable</key><string>rumo-server</string>\
                     <key>CFBundleIdentifier</key><string>{id}</string>\
                     <key>CFBundleShortVersionString</key><string>{version}</string>\
                     </dict></plist>"
                ),
            )
            .unwrap();
            app
        }

        fn sign(app: &Path) {
            run(
                "/usr/bin/codesign",
                &[
                    "--force".as_ref(),
                    "--sign".as_ref(),
                    "-".as_ref(),
                    app.as_ref(),
                ],
            );
        }

        fn download(&self) -> Fetched {
            let folder = self.dir.path().join("download");
            fs::create_dir_all(&folder).unwrap();
            fs::write(folder.join("release.json"), MANIFEST).unwrap();
            Fetched {
                version: "0.0.5".to_string(),
                tag: "server-app-v0.0.5".to_string(),
                archive: folder.join("rumo-server-app.zip"),
                manifest: folder.join("release.json"),
                signed_by: None,
            }
        }

        fn zipped(&self, app: &Path) -> Fetched {
            let download = self.download();
            run(
                "/usr/bin/ditto",
                &[
                    "-c".as_ref(),
                    "-k".as_ref(),
                    "--keepParent".as_ref(),
                    app.as_ref(),
                    download.archive.as_ref(),
                ],
            );
            download
        }

        fn staging(&self) -> PathBuf {
            self.dir.path().join("Applications/.staging")
        }

        fn stage(&self, download: &Fetched) -> Result<Staged, String> {
            stage(download, &self.staging(), &AtomicBool::new(false))
        }

        fn refused(&self, download: &Fetched, why: &str) {
            let error = self.stage(download).unwrap_err();
            assert!(error.contains(why), "{error}");
            assert!(!self.staging().exists(), "{error}");
            assert!(!download.archive.parent().unwrap().exists(), "{error}");
        }
    }

    #[test]
    fn server_app_132_a_good_archive_is_left_checked_under_its_version_in_the_folder_asked_for() {
        let bed = Bed::new();
        let app = bed.app(ID, "0.0.5");
        symlink("note", app.join("Contents/Resources/alias")).unwrap();
        Bed::sign(&app);
        let download = bed.zipped(&app);
        fs::create_dir_all(bed.staging().join("0.0.5/stale")).unwrap();

        let staged = bed.stage(&download).unwrap();

        assert_eq!(staged.app, bed.staging().join("0.0.5").join(app_name()));
        assert_eq!(staged.version, "0.0.5");
        assert_eq!(staged.manifest.schema_version.as_deref(), Some("0007_x"));
        assert_eq!(staged.manifest.contract_version, "1.15.0");
        assert!(staged.app.join("Contents/Resources/alias").is_symlink());
        let inside: Vec<_> = fs::read_dir(bed.staging().join("0.0.5")).unwrap().collect();
        assert_eq!(inside.len(), 1);
        assert_eq!(fs::read_dir(bed.staging()).unwrap().count(), 1);
        assert!(!download.archive.parent().unwrap().exists());
    }

    #[test]
    fn server_app_133_another_bundle_id_or_a_version_that_is_not_the_releases_is_refused() {
        for (id, version, why) in [
            ("com.example.other", "0.0.5", "is com.example.other, not"),
            (ID, "0.0.4", "is version 0.0.4, not 0.0.5"),
        ] {
            let bed = Bed::new();
            let app = bed.app(id, version);
            Bed::sign(&app);
            bed.refused(&bed.zipped(&app), why);
        }
    }

    #[test]
    fn server_app_133_an_app_changed_after_it_was_signed_is_refused() {
        let bed = Bed::new();
        let app = bed.app(ID, "0.0.5");
        Bed::sign(&app);
        fs::write(app.join("Contents/Resources/note"), "two").unwrap();

        bed.refused(&bed.zipped(&app), "code signature");
    }

    #[test]
    fn server_app_131_a_link_that_leaves_the_app_or_names_it_absolutely_is_refused() {
        for absolute in [false, true] {
            let bed = Bed::new();
            let app = bed.app(ID, "0.0.5");
            let target = if absolute {
                app.join("Contents/Resources/note")
            } else {
                fs::write(bed.dir.path().join("build/secret"), "x").unwrap();
                PathBuf::from("../../../secret")
            };
            symlink(target, app.join("Contents/Resources/out")).unwrap();

            bed.refused(&bed.zipped(&app), "leaves the app");
        }
    }

    fn crc32(bytes: &[u8]) -> u32 {
        !bytes.iter().fold(u32::MAX, |crc, byte| {
            (0..8).fold(crc ^ u32::from(*byte), |crc, _| {
                (crc >> 1) ^ (0xEDB8_8320 & (crc & 1).wrapping_neg())
            })
        })
    }

    // `ditto` cannot be asked to write such a name, so the zip is put together by hand.
    fn stored_zip(names: &[&str]) -> Vec<u8> {
        let (mut zip, mut directory) = (Vec::new(), Vec::new());
        for name in names {
            let data = b"x";
            let offset = zip.len() as u32;
            let mut shared = Vec::new();
            shared.write_all(&[20, 0, 0, 0, 0, 0, 0, 0, 0, 0]).unwrap();
            shared.write_all(&crc32(data).to_le_bytes()).unwrap();
            for length in [data.len() as u32, data.len() as u32] {
                shared.write_all(&length.to_le_bytes()).unwrap();
            }
            shared
                .write_all(&(name.len() as u16).to_le_bytes())
                .unwrap();
            shared.write_all(&[0, 0]).unwrap();
            zip.extend_from_slice(b"PK\x03\x04");
            zip.extend_from_slice(&shared);
            zip.extend_from_slice(name.as_bytes());
            zip.extend_from_slice(data);
            directory.extend_from_slice(b"PK\x01\x02\x14\x03");
            directory.extend_from_slice(&shared);
            directory.extend_from_slice(&[0; 6]);
            directory.extend_from_slice(&(0o100_644_u32 << 16).to_le_bytes());
            directory.extend_from_slice(&offset.to_le_bytes());
            directory.extend_from_slice(name.as_bytes());
        }
        let start = zip.len() as u32;
        zip.extend_from_slice(&directory);
        zip.extend_from_slice(b"PK\x05\x06\0\0\0\0");
        for _ in 0..2 {
            zip.extend_from_slice(&(names.len() as u16).to_le_bytes());
        }
        zip.extend_from_slice(&(directory.len() as u32).to_le_bytes());
        zip.extend_from_slice(&start.to_le_bytes());
        zip.extend_from_slice(&[0, 0]);
        zip
    }

    #[test]
    fn server_app_131_an_archive_with_a_path_outside_is_refused_before_anything_is_unpacked() {
        let bed = Bed::new();
        let download = bed.download();
        let inside = format!("{}/ok", app_name());
        let outside = format!("{}/../../../escaped", app_name());
        fs::write(&download.archive, stored_zip(&[&inside, &outside])).unwrap();

        bed.refused(&download, "is not a plain path inside the folder");
        assert!(!bed.dir.path().join("escaped").exists());
    }

    #[test]
    fn server_app_214_a_link_is_refused_whatever_system_the_archive_says_it_was_made_on() {
        for system in [3, 0, 10, 19] {
            let bed = Bed::new();
            let download = bed.download();
            let mut zip = stored_zip(&["index.html", "assets"]);
            let last = zip.windows(4).rposition(|at| at == b"PK\x01\x02").unwrap();
            zip[last + 5] = system;
            zip[last + 38..last + 42].copy_from_slice(&(0o120_777_u32 << 16).to_le_bytes());
            fs::write(&download.archive, zip).unwrap();
            let into = bed.staging();

            let error = stage_web(&download, &into, &AtomicBool::new(false)).unwrap_err();

            assert!(error.contains("is a link"), "{system}: {error}");
            assert!(!into.exists());
        }
    }

    #[test]
    fn server_app_134_cleaning_removes_an_unpacking_cut_halfway_and_nothing_it_did_not_make() {
        let bed = Bed::new();
        let into = bed.staging();
        for folder in ["0.0.5.partial", "0.0.4", "0.0.5", "Someone Else.app"] {
            fs::create_dir_all(into.join(folder).join("x")).unwrap();
        }

        clean(&into, Some("0.0.5"));

        let mut left: Vec<String> = fs::read_dir(&into)
            .unwrap()
            .map(|e| e.unwrap().file_name().into_string().unwrap())
            .collect();
        left.sort();
        assert_eq!(left, ["0.0.5", "Someone Else.app"]);
    }
}

#[test]
fn server_app_223_a_release_says_when_macos_would_ask_for_the_keychain_again() {
    for (more, asks) in [
        ("", false),
        (r#","keychainHelper":1"#, false),
        (r#","keychainHelper":2"#, true),
        (r#","needsKeychain":true"#, true),
    ] {
        let text = format!(r#"{{"commit":"c","contract":1,"contractVersion":"1.0.0"{more}}}"#);
        let manifest: rumo_server_core::updates::staging::Manifest =
            serde_json::from_str(&text).unwrap();
        assert_eq!(manifest.asks_for_the_keychain(), asks, "{more}");
    }
}
