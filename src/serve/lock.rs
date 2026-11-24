//! `<database>.sync.lock`: which process pulls into a database.
//!
//! Two processes pulling into one file would each read every change twice
//! and race each other's writes. The first to start a sync worker takes an
//! exclusive lock on a file beside the database and holds it for as long as
//! it runs; the operating system lets go of it when the process ends, however
//! it ends, so a crash never leaves a stale lock behind.

use std::fs::{File, OpenOptions, TryLockError};
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};

/// A held lock. Dropping it lets go.
#[derive(Debug)]
pub struct SyncLock {
    _file: File,
}

impl SyncLock {
    /// Takes the lock, or answers `None` when another process holds it.
    pub fn take(database: &Path) -> Result<Option<Self>> {
        let path = path_for(database);
        let file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .open(&path)
            .with_context(|| format!("opening {}", path.display()))?;
        match file.try_lock() {
            Ok(()) => Ok(Some(Self { _file: file })),
            Err(TryLockError::WouldBlock) => Ok(None),
            Err(TryLockError::Error(error)) => {
                Err(error).with_context(|| format!("locking {}", path.display()))
            }
        }
    }
}

#[must_use]
pub fn path_for(database: &Path) -> PathBuf {
    let mut name = database
        .file_name()
        .map_or_else(|| "tickets.sqlite3".into(), |name| name.to_os_string());
    name.push(".sync.lock");
    database.with_file_name(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_second_taker_is_told_the_lock_is_held_until_the_first_lets_go() {
        let dir = tempfile::tempdir().unwrap();
        let database = dir.path().join("tickets.sqlite3");
        let first = SyncLock::take(&database).unwrap();
        assert!(first.is_some());
        assert!(SyncLock::take(&database).unwrap().is_none());
        drop(first);
        assert!(SyncLock::take(&database).unwrap().is_some());
    }
}
