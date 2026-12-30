use std::fs;
use std::os::unix::fs::symlink;
use std::path::{Path, PathBuf};

use rumo_server_core::paths::AppPaths;
use rumo_server_core::updates::archive::{Entry, check_plain_names};
use rumo_server_core::updates::web_slot::WebSlot;
use serde_json::json;
use tempfile::TempDir;

struct Bed {
    dir: TempDir,
}

fn page(folder: &Path, version: &str, contract: u64, contract_version: &str) {
    fs::create_dir_all(folder.join("assets")).unwrap();
    fs::write(folder.join("index.html"), version).unwrap();
    fs::write(folder.join(format!("assets/{version}.js")), version).unwrap();
    let stamp = json!({
        "version": version,
        "contract": contract,
        "contractVersion": contract_version,
    });
    fs::write(folder.join("version.json"), stamp.to_string()).unwrap();
}

impl Bed {
    // The app carries 0.0.5, built on contract 1.4.0.
    fn new() -> Bed {
        let bed = Bed {
            dir: tempfile::tempdir().unwrap(),
        };
        page(&bed.bundled(), "0.0.5", 1, "1.4.0");
        bed
    }

    fn bundled(&self) -> PathBuf {
        self.dir.path().join("app/web")
    }

    fn slot(&self) -> WebSlot {
        let paths = AppPaths::new(&self.dir.path().join("root"));
        WebSlot::new(&paths, &self.bundled())
    }

    fn unpacked(&self, version: &str, contract_version: &str) {
        page(&self.slot().partial(version), version, 1, contract_version);
    }

    fn update_to(&self, version: &str) -> PathBuf {
        self.unpacked(version, "1.4.0");
        let release = self.slot().install(version).unwrap();
        self.slot().serve(&release).unwrap();
        release
    }

    fn shows(&self) -> String {
        fs::read_to_string(self.slot().link().join("index.html")).unwrap()
    }

    fn finds(&self, version: &str) -> bool {
        self.slot()
            .link()
            .join(format!("assets/{version}.js"))
            .is_file()
    }
}

#[test]
fn server_app_212_after_the_app_changes_the_copy_that_wins_is_the_newer_one_this_server_can_serve()
{
    // The version and contract of the copy inside the app, and whether the downloaded 0.0.7 stays.
    let cases = [
        ("0.0.6", 1, "1.4.0", true),
        ("0.0.7", 1, "1.4.0", false),
        ("0.0.8", 1, "1.4.0", false),
        ("0.0.5", 1, "1.5.0", true),
        ("0.0.5", 1, "1.3.0", false),
        ("0.0.5", 2, "1.4.0", false),
    ];
    for (version, contract, contract_version, stays) in cases {
        let bed = Bed::new();
        bed.slot().settle().unwrap();
        bed.update_to("0.0.7");
        fs::remove_dir_all(bed.bundled()).unwrap();
        page(&bed.bundled(), version, contract, contract_version);

        let changed = bed.slot().settle().unwrap();

        let case = format!("{version} {contract} {contract_version}");
        assert_eq!(changed, !stays, "{case}");
        assert_eq!(bed.shows(), if stays { "0.0.7" } else { version }, "{case}");
    }
}

#[test]
fn server_app_213_the_link_starts_at_the_app_and_goes_back_to_it_when_a_folder_is_removed() {
    let bed = Bed::new();
    let web = bed.slot().link().parent().unwrap().to_path_buf();

    assert!(bed.slot().settle().unwrap());
    assert_eq!(bed.shows(), "0.0.5");
    assert!(!bed.slot().settle().unwrap());

    let release = bed.update_to("0.0.6");
    fs::remove_dir_all(release).unwrap();
    assert!(!bed.slot().is_whole());
    assert!(bed.slot().settle().unwrap());
    assert_eq!(bed.shows(), "0.0.5");

    fs::remove_dir_all(web).unwrap();
    assert!(bed.slot().settle().unwrap());
    assert_eq!(bed.shows(), "0.0.5");
}

#[test]
fn server_app_214_an_open_tab_finds_the_files_of_the_version_replaced_and_no_older_one() {
    let bed = Bed::new();
    bed.slot().settle().unwrap();

    let first = bed.update_to("0.0.6");
    assert!(bed.finds("0.0.6") && bed.finds("0.0.5"));

    let second = bed.update_to("0.0.7");
    assert!(bed.finds("0.0.7") && bed.finds("0.0.6"));
    assert!(!bed.finds("0.0.5"));

    bed.slot().prune(&[&second, &first]);
    assert!(first.is_dir() && second.is_dir());
    let third = bed.update_to("0.0.8");
    bed.slot().prune(&[&third, &second]);
    assert!(!first.exists() && second.is_dir());
    assert!(!bed.finds("0.0.6"));
    assert_eq!(fs::read_dir(third.parent().unwrap()).unwrap().count(), 4);
}

#[test]
fn server_app_214_a_release_that_cannot_be_served_is_refused_and_changes_nothing() {
    let bed = Bed::new();
    bed.slot().settle().unwrap();
    let refused = |version: &str| bed.slot().install(version).unwrap_err();

    bed.unpacked("0.0.6", "1.5.0");
    assert!(refused("0.0.6").contains("comes with the server update"));

    bed.unpacked("0.0.6", "1.4.0");
    fs::rename(bed.slot().partial("0.0.6"), bed.slot().partial("0.0.7")).unwrap();
    assert!(refused("0.0.7").contains("is version 0.0.6, not 0.0.7"));

    bed.unpacked("0.0.6", "1.4.0");
    fs::remove_file(bed.slot().partial("0.0.6").join("index.html")).unwrap();
    assert!(refused("0.0.6").contains("no index.html"));

    assert_eq!(bed.shows(), "0.0.5");
    assert!(!bed.slot().partial("0.0.6").exists());
}

#[test]
fn server_app_214_an_archive_with_a_link_or_a_path_that_leaves_the_folder_is_refused() {
    let entries = |name: &str, link: bool| {
        vec![
            Entry {
                name: "index.html".to_string(),
                link: false,
            },
            Entry {
                name: name.to_string(),
                link,
            },
        ]
    };
    assert_eq!(check_plain_names(&entries("assets/app.js", false)), Ok(()));
    for (name, link) in [
        ("assets/out", true),
        ("../secret", false),
        ("/etc/hosts", false),
        ("assets/../../secret", false),
        ("INDEX.html", false),
    ] {
        assert!(check_plain_names(&entries(name, link)).is_err(), "{name}");
    }
}

#[test]
fn server_app_213_a_link_to_a_folder_outside_the_releases_is_replaced() {
    let bed = Bed::new();
    let outside = bed.dir.path().join("outside");
    page(&outside, "0.0.9", 1, "1.4.0");
    bed.slot().settle().unwrap();
    let link = bed.slot().link();
    fs::remove_file(&link).unwrap();
    symlink(&outside, &link).unwrap();

    assert!(bed.slot().settle().unwrap());
    assert_eq!(bed.shows(), "0.0.5");
}
