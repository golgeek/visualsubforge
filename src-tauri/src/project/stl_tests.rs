use super::*;
use crate::document::{Action, Documents};
use serde_json::{Value, json};

fn action(docs: &Documents, action: Action) -> Value {
    let before = serde_json::to_value(docs.apply(Action::Status, 0, 0).unwrap()).unwrap();
    serde_json::to_value(
        docs.apply(
            action,
            before["generation"].as_u64().unwrap(),
            before["revision"].as_u64().unwrap(),
        )
        .unwrap(),
    )
    .unwrap()
}
fn open(docs: &Documents, target: &Path) -> Value {
    action(
        docs,
        Action::Open {
            path: target.to_str().unwrap().into(),
            discard: true,
        },
    )
}
fn project(root: &Path) -> Project {
    let mut p = tests::fixture(root);
    p.media_path = None;
    p.media_identity = None;
    p.position_seconds = 0.;
    p.subtitle_path = Some("work.srt".into());
    p.version = 2;
    p
}
const SOURCE: &str = "1\n00:00:01,000 --> 00:00:02,000\nFirst\n\n2\n00:00:03,000 --> 00:00:04,000\n<font color=\"#FF0000\">Unique</font>\n\n";
const PROFILE: &str = r#"{"schema_version":1,"fps":25,"min_tail_frames":2}"#;
#[test]
fn stl_project_remaps_only_exceptions_and_refuses_changed_subtitles() {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let target = root.join("work.srt");

    fs::write(&target, SOURCE).unwrap();
    let docs = Documents::default();
    let start = open(&docs, &target);
    action(
        &docs,
        Action::Delete {
            cue_id: start["cues"][0]["id"].as_u64().unwrap(),
        },
    );
    let saved = action(&docs, Action::Save { path: None });
    let id = saved["cues"][0]["id"].as_u64().unwrap();
    assert_ne!(id, 1);
    let mut settings =
        serde_json::to_value(vsf_application::conversion::StlSettings::default()).unwrap();
    settings["originalTitle"] = json!("Title");
    settings["placements"] = json!([{"cueId":id.to_string(),"row":4,"align":0,"offsets":[7]}]);
    let mut json = serde_json::to_value(project(&root)).unwrap();
    json["version"] = json!(12);
    json["stl"] = json!({"sha256": "0".repeat(64), "settings":settings,"profile":PROFILE,"lastPicture":"00:00:05:00"});
    let mut p = project(&root);
    p.stl_input = Some(StlWorkspaceInput {
        generation: saved["generation"].as_u64().unwrap(),
        revision: saved["revision"].as_u64().unwrap(),
        settings: serde_json::from_value(json["stl"]["settings"].clone()).unwrap(),
        profile: PROFILE.into(),
        last_picture: "00:00:05:00".into(),
    });
    let path = root.join("test.vsfproject");
    Projects::default()
        .save_document(&docs, Some(&target), &path, None, p, false)
        .unwrap();
    let raw = fs::read(&path).unwrap();
    let stored: Value = serde_json::from_slice(&raw).unwrap();
    assert_eq!(stored["version"], 12);
    assert_eq!(stored["stl"]["settings"]["placements"][0]["cueId"], "1");
    assert_eq!(stored["stl"]["profile"], PROFILE);
    assert_eq!(stored["stl"]["lastPicture"], "00:00:05:00");
    assert!(!String::from_utf8_lossy(&raw).contains("Unique"));
    Projects::default().open(&path).unwrap();
    let mut invalid = stored.clone();
    invalid["stl"]["settings"]["placements"][0]["cueId"] = json!("2");
    fs::write(&path, serde_json::to_vec(&invalid).unwrap()).unwrap();
    assert!(Projects::default().open(&path).is_err());
    fs::write(&path, raw).unwrap();
    fs::write(&target, SOURCE).unwrap();
    assert!(Projects::default().open(&path).is_err());
}

#[test]
fn stl_project_verifies_local_master_and_rebinds_original_records() {
    use vsf_application::conversion::{
        self, ConversionFormat, ConversionOptions, ConversionPrecision,
    };
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap();
    let path = root.join("captions.vsfproject");
    let target = root.join("work.srt");
    let master = root.join("source.STL");
    let parsed = subtitle_formats::parse(
        "1\n00:00:01,000 --> 00:00:02,000\nFirst\n\n2\n00:00:03,000 --> 00:00:04,000\nUnique\n\n",
        None,
    )
    .unwrap();
    let options = ConversionOptions {
        target: ConversionFormat::Stl25,
        precision: ConversionPrecision::Exact,
    };
    let (proposal, _) = conversion::propose_stl(
        &parsed.document,
        &parsed.source,
        options,
        &Default::default(),
        || Ok(()),
    )
    .unwrap();
    let mut bytes = proposal.bytes().unwrap().to_vec();
    bytes[1152 + 13] = 8;
    bytes[511] = 0xfe;
    fs::write(&master, &bytes).unwrap();
    let docs = Documents::default();
    let wire = open(&docs, &master);
    action(&docs, Action::Delete { cue_id: 1 });
    action(
        &docs,
        Action::Save {
            path: Some(target.to_str().unwrap().into()),
        },
    );
    Projects::default()
        .save_document(&docs, Some(&target), &path, None, project(&root), false)
        .unwrap();
    let json: Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    assert_eq!(json["stl"]["master"]["name"], "source.STL");
    #[cfg(unix)]
    {
        let alias = root.join("alias.vsfproject");
        std::os::unix::fs::symlink(&master, &alias).unwrap();
        let resolved = destination(&alias).unwrap();
        let result = Projects::default().save_document(
            &docs,
            Some(&target),
            &resolved,
            None,
            project(&root),
            false,
        );
        assert!(matches!(result, Err(ProjectSaveFailure::ProtectedSource)));
        assert_eq!(fs::read(&master).unwrap(), bytes);
    }
    assert_eq!(json["stl"]["settings"]["placements"], json!([]));
    assert!(!json["stl"].to_string().contains("Unique"));
    let restored = Documents::default();
    let projects = Projects::default();
    let token = projects.open(&path).unwrap().token;
    let doc = open(&restored, &target);
    restored
        .attach_quality_project(
            &projects,
            token,
            doc["generation"].as_u64().unwrap(),
            doc["revision"].as_u64().unwrap(),
            None,
            0,
        )
        .unwrap();
    let result = action(&restored, Action::Status);
    let placement = &result["stlSource"]["settings"]["placements"][0];
    assert_eq!(placement["cueId"], "1");
    assert_eq!(placement["row"], 8);
    assert_eq!(
        result["stlSource"]["openAttributes"],
        wire["stlSource"]["openAttributes"]
    );
    assert_eq!(fs::read(&master).unwrap(), bytes);
    bytes[511] = 1;
    fs::write(&master, bytes).unwrap();
    assert!(Projects::default().open(&path).is_err());
}

#[test]
fn stl_workspace_does_not_reuse_translation_project_versions() {
    let dir = tempfile::tempdir().unwrap();
    let mut p = project(dir.path());
    p.translation = Some(
        serde_json::from_value(json!({
            "languages": {"target": "fr-CA"},
            "reference": null,
            "copiedFrom": null
        }))
        .unwrap(),
    );
    assert_eq!(p.version_for_save(), 10);
    p.stl = Some(StlProjectData::default());
    assert_eq!(p.version_for_save(), 12);
    for version in [10, 11] {
        p.version = version;
        assert!(p.validate().is_err());
    }
    let mut translation = serde_json::to_value(&p.translation).unwrap();
    translation["memory"] = json!({"path":"series.vsftm", "memoryId":"e".repeat(32)});
    p.translation = Some(serde_json::from_value(translation).unwrap());
    p.version = p.version_for_save();
    assert_eq!(p.version, 12);
    p.validate().unwrap();
    p.stl = None;
    p.version = p.version_for_save();
    assert_eq!(p.version, 11);
    p.validate().unwrap();
}
