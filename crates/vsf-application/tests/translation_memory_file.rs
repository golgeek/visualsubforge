//! Real local files, including competing readers and cooperative writer locks.
use std::{fs, path::Path};
use vsf_application::{
    save_lease,
    translation_memory::{Direction, Record, Term},
    translation_memory_file::Memory,
};

fn term(id: u32) -> Record {
    Record::Term(Term {
        id: format!("{id:032x}"),
        direction: Direction {
            source: "en".parse().unwrap(),
            target: "fr-CA".parse().unwrap(),
        },
        source: format!("Cove {id}"),
        preferred: format!("Anse {id}"),
        note: None,
    })
}

fn create(path: &Path) -> Memory {
    Memory::create(path, &[], || Ok(())).unwrap()
}

fn read(path: &Path) -> Memory {
    Memory::open(path, || Ok(())).unwrap()
}

fn save(memory: &Memory, id: u32) -> Result<Memory, String> {
    memory
        .version()
        .replace([Ok(term(id))].into_iter(), &[], || Ok(()))
}

#[test]
fn publishes_complete_versions_and_preserves_open_readers_and_backups() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("Île");
    let first = create(&path);
    assert_eq!(first.record_count(), 0);
    let mut next = save(&first, 1).unwrap();
    assert_eq!(next.publication().memory_id, first.publication().memory_id);
    assert_ne!(
        first.publication().publication_id,
        next.publication().publication_id
    );
    let backup = root.path().join("copy");
    fs::copy(&path, &backup).unwrap();
    let mut current = next
        .version()
        .replace(
            (0..2).map(|i| if i == 0 { next.get(i) } else { Ok(term(2)) }),
            &[],
            || Ok(()),
        )
        .unwrap();
    assert_eq!(next.get(0).unwrap(), term(1));
    assert_eq!(current.get(1).unwrap(), term(2));
    let moved = root.path().join("moved");
    fs::rename(&path, &moved).unwrap();
    assert!(save(&current, 3).is_err());
    assert!(!path.exists());
    let mut reopened = read(&moved);
    assert_eq!(reopened.publication(), current.publication());
    assert_eq!(reopened.get(1).unwrap(), term(2));
    fs::copy(&backup, &path).unwrap();
    let mut restored = read(&path);
    assert_eq!(restored.publication(), next.publication());
    assert_eq!(restored.get(0).unwrap(), term(1));
    assert!(
        save(&next, 4).is_err(),
        "restored bytes belong to a different file"
    );
}

#[test]
fn refuses_contention_stale_saves_and_in_place_edits_with_unchanged_ids() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("memory");
    let first = create(&path);
    let second = read(&path);
    let lease = save_lease::acquire(&path.canonicalize().unwrap()).unwrap();
    assert!(save(&second, 1).is_err());
    assert_eq!(read(&path).record_count(), 0);
    drop(lease);
    let next = save(&first, 1).unwrap();
    assert!(save(&second, 2).is_err());
    let mut stale = read(&path);
    let edit = fs::read_to_string(&path)
        .unwrap()
        .replace("Anse 1", "Anse 2");
    fs::write(&path, &edit).unwrap();
    assert_eq!(read(&path).publication(), next.publication());
    assert!(stale.get(0).is_err());
    assert!(save(&next, 3).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), edit);
}

#[test]
fn refuses_source_aliases_existing_files_directories_and_unsupported_versions() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("memory");
    assert!(Memory::create(&path, &[root.path().join("MEMORY")], || Ok(())).is_err());
    assert!(!path.exists());
    assert!(Memory::open(root.path(), || Ok(())).is_err());
    assert!(Memory::create(root.path(), &[], || Ok(())).is_err());
    let memory = create(&path);
    let bytes = fs::read(&path).unwrap();
    assert!(Memory::create(&path, &[], || Ok(())).is_err());
    assert!(
        memory
            .version()
            .replace(
                [Ok(term(1))].into_iter(),
                std::slice::from_ref(&path),
                || Ok(())
            )
            .is_err()
    );
    assert_eq!(fs::read(&path).unwrap(), bytes);
    let future = b"{\"format\":\"vsfTranslationMemory\",\"version\":2,\"new\":42}\n";
    fs::write(&path, future).unwrap();
    assert_eq!(
        Memory::open(&path, || Ok(())).err().unwrap(),
        "Unsupported translation memory version"
    );
    assert!(save(&memory, 2).is_err());
    assert_eq!(fs::read(&path).unwrap(), future);
}

#[test]
fn read_only_and_multiply_linked_memories_remain_readable_and_unchanged() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("memory");
    let memory = create(&path);
    let bytes = fs::read(&path).unwrap();
    let permissions = fs::metadata(&path).unwrap().permissions();
    let mut locked = permissions.clone();
    locked.set_readonly(true);
    fs::set_permissions(&path, locked).unwrap();
    assert_eq!(read(&path).publication(), memory.publication());
    let denied = save(&memory, 1);
    fs::set_permissions(&path, permissions).unwrap();
    assert!(denied.is_err());
    let alias = root.path().join("alias");
    fs::hard_link(&path, &alias).unwrap();
    assert!(save(&memory, 2).is_err());
    assert!(save(&read(&alias), 3).is_err());
    assert_eq!(fs::read(&alias).unwrap(), bytes);
    assert_eq!(fs::read(&path).unwrap(), bytes);
}

#[cfg(unix)]
#[test]
fn preserves_symlinks_and_detects_retargeting_and_dangling_links() {
    use std::os::unix::fs::{PermissionsExt, symlink};
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("memory");
    let link = root.path().join("link");
    symlink(&path, &link).unwrap();
    assert!(Memory::create(&link, &[], || Ok(())).is_err());
    assert!(!path.exists());
    let original = create(&path);
    let linked = read(&link);
    assert!(
        original
            .version()
            .replace(std::iter::empty(), std::slice::from_ref(&link), || Ok(()))
            .is_err()
    );
    let updated = save(&linked, 1).unwrap();
    assert_eq!(fs::read_link(&link).unwrap(), path);
    assert_eq!(read(&path).get(0).unwrap(), term(1));
    assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o077, 0);
    let copy = root.path().join("copy");
    fs::copy(&path, &copy).unwrap();
    fs::remove_file(&link).unwrap();
    symlink(&copy, &link).unwrap();
    assert!(save(&updated, 2).is_err());
    assert_eq!(fs::read(&path).unwrap(), fs::read(&copy).unwrap());
}

#[test]
fn detects_changes_during_staging_and_removes_abandoned_private_files() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("memory");
    let memory = save(&create(&path), 1).unwrap();
    let count = || fs::read_dir(root.path()).unwrap().count();
    let entries = count();
    let edit = fs::read_to_string(&path)
        .unwrap()
        .replace("Anse 1", "Anse 9");
    let records = (0..1).map(|_| {
        assert!(save_lease::acquire(&path).is_err());
        fs::write(&path, &edit).unwrap();
        Ok(term(2))
    });
    assert!(memory.version().replace(records, &[], || Ok(())).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), edit);
    assert_eq!(count(), entries);
    let current = read(&path);
    let rows = [Ok(term(1)), Err("Interrupted input".into())];
    assert!(
        current
            .version()
            .replace(rows.into_iter(), &[], || Ok(()))
            .is_err()
    );
    assert_eq!(fs::read_to_string(&path).unwrap(), edit);
    assert_eq!(count(), entries);
}

#[test]
fn cancellation_at_each_checkpoint_aborts_before_commit_and_releases_the_lease() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("memory");
    let memory = create(&path);
    let original = fs::read(&path).unwrap();
    let entries = fs::read_dir(root.path()).unwrap().count();
    for cancel in 1..100 {
        let mut n = 0;
        let result = memory
            .version()
            .replace((1..4).map(|i| Ok(term(i))), &[], || {
                n += 1;
                if n == cancel {
                    Err("Cancelled".into())
                } else {
                    Ok(())
                }
            });
        if n < cancel {
            assert_eq!(result.unwrap().record_count(), 3);
            assert_eq!(read(&path).get(2).unwrap(), term(3));
            return;
        }
        assert_eq!(result.err().unwrap(), "Cancelled");
        assert_eq!(fs::read(&path).unwrap(), original);
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), entries);
        drop(save_lease::acquire(&path).unwrap());
    }
    panic!("no successful save");
}

#[test]
fn racing_creation_and_late_staging_corruption_cannot_replace_user_data() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("memory");
    let mut created = false;
    let result = Memory::create(&path, &[], || {
        if !created && fs::read_dir(root.path()).unwrap().count() >= 2 {
            fs::write(&path, b"another writer").unwrap();
            created = true;
        }
        Ok(())
    });
    assert!(created && result.is_err());
    assert_eq!(fs::read(&path).unwrap(), b"another writer");
    fs::remove_file(&path).unwrap();
    let memory = create(&path);
    let original = fs::read(&path).unwrap();
    let mut corrupted = false;
    let result = memory
        .version()
        .replace([Ok(term(1))].into_iter(), &[], || {
            if !corrupted {
                for entry in fs::read_dir(root.path()).unwrap() {
                    let sibling = entry.unwrap().path();
                    if sibling != path && fs::metadata(&sibling).unwrap().len() > 0 {
                        fs::write(&sibling, b"corrupt").unwrap();
                        corrupted = true;
                    }
                }
            }
            Ok(())
        });
    assert!(corrupted && result.is_err());
    assert_eq!(fs::read(&path).unwrap(), original);
    assert_eq!(fs::read_dir(root.path()).unwrap().count(), 2);
}

#[test]
fn detects_same_length_valid_row_edits_even_with_restored_modified_time() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("memory");
    let memory = save(&create(&path), 1).unwrap();
    let before = fs::metadata(&path).unwrap().modified().unwrap();
    let edit = fs::read_to_string(&path)
        .unwrap()
        .replace("Anse 1", "Anse 2");
    fs::write(&path, &edit).unwrap();
    fs::File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_modified(before)
        .unwrap();
    assert_eq!(read(&path).publication(), memory.publication());
    assert!(save(&memory, 2).is_err());
    assert_eq!(fs::read_to_string(&path).unwrap(), edit);
}

#[test]
fn concurrent_editors_only_publish_once_from_a_shared_base() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("memory");
    let first = create(&path);
    let second = read(&path);
    let barrier = std::sync::Barrier::new(2);
    let outcomes = std::thread::scope(|scope| {
        let left = scope.spawn(|| {
            barrier.wait();
            save(&first, 1)
        });
        barrier.wait();
        let right = save(&second, 2);
        [left.join().unwrap(), right]
    });
    let mut winners = outcomes.into_iter().filter_map(Result::ok);
    let mut winner = winners.next().unwrap();
    assert!(winners.next().is_none());
    assert_eq!(read(&path).get(0).unwrap(), winner.get(0).unwrap());
}

#[test]
fn lease_creation_protects_missing_sources_including_long_compatibility_names() {
    let root = tempfile::tempdir().unwrap();
    for name in ["episode".to_owned(), "x".repeat(100)] {
        let source = root.path().join(format!(".{name}.vsf-lock"));
        let path = root.path().join(name);
        assert!(Memory::create(&path, std::slice::from_ref(&source), || Ok(())).is_err());
        assert!(!path.exists());
        assert!(!source.exists());
        let memory = create(&path);
        assert_eq!(save(&memory, 1).unwrap().record_count(), 1);
    }
}

#[cfg(unix)]
#[test]
fn refuses_a_redirected_lease_before_creating_its_target() {
    let root = tempfile::tempdir().unwrap();
    let source = root.path().join("source.srt");
    let path = root.path().join("episode");
    std::os::unix::fs::symlink(&source, root.path().join(".episode.vsf-lock")).unwrap();
    assert!(Memory::create(&path, std::slice::from_ref(&source), || Ok(())).is_err());
    assert!(!path.exists());
    assert!(!source.exists());
}

#[cfg(unix)]
#[test]
fn a_moved_parent_cannot_redirect_lease_creation_into_another_directory() {
    let root = tempfile::tempdir().unwrap();
    let old = root.path().join("old");
    let other = root.path().join("other");
    fs::create_dir(&old).unwrap();
    fs::create_dir(&other).unwrap();
    let memory = create(&old.join("memory"));
    fs::rename(&old, root.path().join("moved")).unwrap();
    std::os::unix::fs::symlink(&other, &old).unwrap();
    let protected = other.join(".memory.vsf-lock");
    assert!(
        memory
            .version()
            .replace(std::iter::empty(), std::slice::from_ref(&protected), || Ok(
                ()
            ))
            .is_err()
    );
    assert!(!protected.exists());
}

#[cfg(unix)]
#[test]
fn a_redirected_source_cannot_be_recreated_by_a_first_save_lease() {
    let root = tempfile::tempdir().unwrap();
    let original = root.path().join("original");
    let path = root.path().join("memory");
    let lock = root.path().join(".memory.vsf-lock");
    let source = root.path().join("source.srt");
    create(&original);
    fs::copy(&original, &path).unwrap();
    let memory = read(&path);
    std::os::unix::fs::symlink(&lock, &source).unwrap();
    let bytes = fs::read(&path).unwrap();
    assert!(
        memory
            .version()
            .replace(std::iter::empty(), &[source], || Ok(()))
            .is_err()
    );
    assert!(!lock.exists());
    assert_eq!(fs::read(&path).unwrap(), bytes);
}

#[test]
fn rechecks_destination_and_stage_after_the_last_checkpoint() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("memory");
    let initial = save(&create(&path), 1).unwrap();
    // Count a successful replacement of the same shape so this also exercises
    // the final checkpoint if streaming gains more cancellation checks.
    let mut last = 0;
    let memory = initial
        .version()
        .replace([Ok(term(2))].into_iter(), &[], || {
            last += 1;
            Ok(())
        })
        .unwrap();
    let bytes = fs::read(&path).unwrap();
    let alias = root.path().join("late-link");
    for link_stage in [false, true] {
        let mut count = 0;
        let result = memory
            .version()
            .replace([Ok(term(3))].into_iter(), &[], || {
                count += 1;
                if count == last {
                    let file = if link_stage {
                        fs::read_dir(root.path())
                            .unwrap()
                            .map(|entry| entry.unwrap().path())
                            .find(|file| file != &path && fs::metadata(file).unwrap().len() > 0)
                            .unwrap()
                    } else {
                        path.clone()
                    };
                    fs::hard_link(file, &alias).unwrap();
                }
                Ok(())
            });
        assert!(alias.exists());
        assert!(result.is_err());
        assert_eq!(fs::read(&path).unwrap(), bytes);
        fs::remove_file(&alias).unwrap();
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 2);
    }
    assert_eq!(read(&path).get(0).unwrap(), term(2));
}

#[cfg(unix)]
#[test]
fn unresolved_protected_link_reports_the_source_for_create_and_replace() {
    let root = tempfile::tempdir().unwrap();
    let path = root.path().join("memory");
    let source = root.path().join("source.srt");
    std::os::unix::fs::symlink("missing.srt", &source).unwrap();
    let protected = std::slice::from_ref(&source);
    let message = "Cannot verify a protected source. Restore or relink it before saving.";
    assert_eq!(
        Memory::create(&path, protected, || Ok(())).err().unwrap(),
        message
    );
    assert!(!path.exists());
    let memory = create(&path);
    let bytes = fs::read(&path).unwrap();
    let result = memory
        .version()
        .replace([Ok(term(1))].into_iter(), protected, || Ok(()));
    assert_eq!(result.err().unwrap(), message);
    assert_eq!(fs::read(&path).unwrap(), bytes);
    fs::write(root.path().join("missing.srt"), "original").unwrap();
    memory
        .version()
        .replace([Ok(term(1))].into_iter(), protected, || Ok(()))
        .unwrap();
    assert_eq!(fs::read_to_string(&source).unwrap(), "original");
}
