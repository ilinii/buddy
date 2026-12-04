//! Repair interrupted Buddy recordings without rewriting their audio payload.
use std::{
    fs::{self, OpenOptions},
    io::{self, Read, Seek, SeekFrom, Write},
    path::Path,
};

const HEADER_LEN: u64 = 44;
const TRACKS: [&str; 2] = ["microphone.wav", "system.wav"];

/// The native writer uses Hound's canonical mono 16-bit PCM format. Reject
/// other layouts instead of guessing where their samples or metadata end.
fn repair(path: &Path, sample_rate: u32) -> io::Result<()> {
    let bad_format =
        || io::Error::new(io::ErrorKind::InvalidData, "unexpected retained WAV format");
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(e) => return Err(e),
    };
    if !metadata.file_type().is_file() {
        return Err(bad_format());
    }
    let mut file = OpenOptions::new().read(true).write(true).open(path)?;
    let len = file.metadata()?.len();
    let mut h = [0; HEADER_LEN as usize];
    file.read_exact(&mut h)?;
    if &h[..4] != b"RIFF"
        || &h[8..16] != b"WAVEfmt "
        || h[16..20] != 16u32.to_le_bytes()
        || h[20..24] != [1, 0, 1, 0]
        || h[24..28] != sample_rate.to_le_bytes()
        || h[28..32] != (2 * sample_rate).to_le_bytes()
        || h[32..36] != [2, 0, 16, 0]
        || &h[36..40] != b"data"
    {
        return Err(bad_format());
    }

    // Only complete frames are playable. Leave a possible trailing partial
    // frame untouched on disk, outside the declared WAV payload.
    let bytes = (len - HEADER_LEN) & !1;
    let riff_size = u32::try_from(bytes + HEADER_LEN - 8).map_err(|_| bad_format())?;
    let data_size = (bytes as u32).to_le_bytes();
    let riff_size = riff_size.to_le_bytes();
    if h[40..44] != data_size || h[4..8] != riff_size {
        file.seek(SeekFrom::Start(40))?;
        file.write_all(&data_size)?;
        file.seek(SeekFrom::Start(4))?;
        file.write_all(&riff_size)?;
        file.sync_data()?;
    }
    Ok(())
}

pub(super) fn recover(dir: &Path, rate: u32) -> Vec<String> {
    TRACKS
        .into_iter()
        .filter_map(|name| {
            repair(&dir.join(name), rate)
                .err()
                .map(|e| format!("Could not recover retained audio ({name}): {e}. Audio payload was not changed."))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        process::Command,
        thread,
        time::{Duration, Instant},
    };

    const RATE: u32 = 16_000;
    const CHILD: &str = "BUDDY_TEST_WAV_CHILD";

    // Separate process: killing it bypasses Hound's Drop/finalize.
    #[test]
    fn retained_audio_writer_child() {
        let Some(dir) = std::env::var_os(CHILD) else {
            return;
        };
        let dir = Path::new(&dir);
        let mode = fs::read_to_string(dir.join("mode")).unwrap();
        let mut writers = Vec::new();
        for (i, name) in TRACKS.iter().enumerate() {
            if mode == "one" && i == 1 {
                break;
            }
            let mut writer = hound::WavWriter::create(
                dir.join(name),
                hound::WavSpec {
                    channels: 1,
                    sample_rate: RATE,
                    bits_per_sample: 16,
                    sample_format: hound::SampleFormat::Int,
                },
            )
            .unwrap();
            for frame in 0..32_000 {
                if mode == "paused" && frame == 8_000 {
                    writer.flush().unwrap();
                }
                writer
                    .write_sample(if i == 0 { 1234i16 } else { -2345i16 })
                    .unwrap();
            }
            writers.push(writer);
        }
        if mode == "normal" {
            for writer in writers {
                writer.finalize().unwrap();
            }
            return;
        }
        fs::write(dir.join("ready"), []).unwrap();
        loop {
            thread::sleep(Duration::from_secs(1));
            std::hint::black_box(&writers);
        }
    }

    #[test]
    fn repairs_interrupted_single_and_dual_tracks_and_preserves_normal_finish() {
        for mode in ["one", "both", "paused", "normal"] {
            let dir = std::env::temp_dir().join(format!(
                "buddy-retained-audio-{}-{mode}",
                std::process::id()
            ));
            fs::create_dir(&dir).unwrap();
            fs::write(dir.join("mode"), mode).unwrap();
            let test = format!("{}::retained_audio_writer_child", module_path!());
            // module_path starts with the crate identifier; libtest names don't.
            let (_, test) = test.split_once("::").unwrap();
            let mut child = Command::new(std::env::current_exe().unwrap())
                .args(["--exact", test])
                .env(CHILD, &dir)
                .spawn()
                .unwrap();
            if mode == "normal" {
                assert!(child.wait().unwrap().success());
            } else {
                let deadline = Instant::now() + Duration::from_secs(10);
                while !dir.join("ready").exists() && Instant::now() < deadline {
                    thread::sleep(Duration::from_millis(10));
                }
                let ready = dir.join("ready").exists();
                let _ = child.kill();
                child.wait().unwrap();
                assert!(ready, "child never reached recording state: {mode}");
            }
            let before: Vec<_> = TRACKS
                .iter()
                .map(|name| fs::read(dir.join(name)).ok())
                .collect();
            assert!(before[0].is_some());
            assert_eq!(before[1].is_some(), mode != "one");
            assert!(recover(&dir, RATE).is_empty());
            for (i, (name, original)) in TRACKS.iter().zip(before.iter()).enumerate() {
                let Some(original) = original else { continue };
                let bytes = fs::read(dir.join(name)).unwrap();
                if mode != "normal" {
                    let declared = u32::from_le_bytes(original[40..44].try_into().unwrap());
                    assert!(declared < (original.len() - 44) as u32);
                }
                assert_eq!(&bytes[44..], &original[44..]);
                if mode == "normal" {
                    assert_eq!(&bytes, original);
                }
                let mut reader = hound::WavReader::open(dir.join(name)).unwrap();
                let samples: Vec<i16> = reader.samples().collect::<Result<_, _>>().unwrap();
                assert_eq!(samples.len(), (original.len() - 44) / 2);
                assert!(samples.len() > 8_000);
                assert!(samples
                    .iter()
                    .all(|&x| x == if i == 0 { 1234 } else { -2345 }));
                assert!(recover(&dir, RATE).is_empty());
                assert_eq!(fs::read(dir.join(name)).unwrap(), bytes);
            }
            fs::remove_dir_all(dir).unwrap();
        }
    }

    #[test]
    fn malformed_track_is_unchanged_and_does_not_block_the_other() {
        let dir =
            std::env::temp_dir().join(format!("buddy-malformed-audio-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let invalid = b"truncated WAV";
        fs::write(dir.join(TRACKS[0]), invalid).unwrap();
        let path = dir.join(TRACKS[1]);
        let mut writer = hound::WavWriter::create(
            &path,
            hound::WavSpec {
                channels: 1,
                sample_rate: RATE,
                bits_per_sample: 16,
                sample_format: hound::SampleFormat::Int,
            },
        )
        .unwrap();
        writer.write_sample(2345i16).unwrap();
        writer.finalize().unwrap();
        let mut audio = fs::read(&path).unwrap();
        audio[40..44].fill(0);
        audio.push(77); // incomplete trailing sample
        fs::write(&path, &audio).unwrap();
        let warnings = recover(&dir, RATE);
        assert_eq!(warnings.len(), 1);
        assert!(warnings[0].contains(TRACKS[0]));
        assert_eq!(fs::read(dir.join(TRACKS[0])).unwrap(), invalid);
        assert_eq!(&fs::read(&path).unwrap()[44..], &audio[44..]);
        let mut reader = hound::WavReader::open(path).unwrap();
        assert_eq!(
            reader
                .samples::<i16>()
                .collect::<Result<Vec<_>, _>>()
                .unwrap(),
            vec![2345]
        );
        fs::remove_dir_all(dir).unwrap();
    }
}
