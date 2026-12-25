//! Containers that must be turned away before Symphonia probes them.

use std::io::Read;

const ID3V2_HEADER_LEN: usize = 10;

/// Length of the ID3v2 tag at the start of `data`, `0` without one.
pub fn id3v2_tag_len(data: &[u8]) -> usize {
    if data.len() >= ID3V2_HEADER_LEN && data[0..3] == *b"ID3" {
        let size = ((data[6] as usize & 0x7f) << 21)
            | ((data[7] as usize & 0x7f) << 14)
            | ((data[8] as usize & 0x7f) << 7)
            | (data[9] as usize & 0x7f);
        // ID3v2.4 can close the tag with a copy of the header, which `size` leaves out.
        let footer = if data[5] & 0x10 != 0 {
            ID3V2_HEADER_LEN
        } else {
            0
        };
        ID3V2_HEADER_LEN + size + footer
    } else {
        0
    }
}

/// Error text when `reader` starts with a container Psysonic has no decoder for
/// but Symphonia would open anyway.
///
/// These files carry the header of the WAV they were made from. Symphonia skips
/// their own magic as junk, finds that header and plays the compressed data
/// behind it as PCM, which is loud white noise.
///
/// Reads from the start of the file up to the magic, past an ID3v2 tag. The
/// caller rewinds. The text ends up in a toast that keeps 80 characters.
pub fn reject_undecodable_container(mut reader: impl Read) -> Result<(), String> {
    let mut head = [0_u8; ID3V2_HEADER_LEN];
    let mut magic = [0_u8; 4];
    if reader.read_exact(&mut head).is_err() {
        return Ok(());
    }
    match id3v2_tag_len(&head) {
        0 => magic.copy_from_slice(&head[..4]),
        tag_len => {
            let rest = (tag_len - ID3V2_HEADER_LEN) as u64;
            let skipped = std::io::copy(&mut reader.by_ref().take(rest), &mut std::io::sink());
            if !matches!(skipped, Ok(n) if n == rest) || reader.read_exact(&mut magic).is_err() {
                return Ok(());
            }
        }
    }
    let name = match &magic {
        b"MAC " | b"MACF" => "Monkey's Audio (.ape)",
        b"wvpk" => "WavPack (.wv)",
        b"OFR " => "OptimFROG (.ofr)",
        b"tBaK" => "TAK (.tak)",
        b"OSQ " => "OSQ (.osq)",
        b"LPAC" => "LPAC (.pac)",
        _ => return Ok(()),
    };
    Err(format!("{name} files are not supported"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn with_id3v2(tag_body: usize, audio: &[u8]) -> Vec<u8> {
        let mut data = b"ID3\x04\x00\x00".to_vec();
        for shift in [21, 14, 7, 0] {
            data.push(((tag_body >> shift) & 0x7f) as u8);
        }
        data.resize(data.len() + tag_body, 0);
        data.extend_from_slice(audio);
        data
    }

    #[test]
    fn names_the_containers_it_rejects() {
        for (head, name) in [
            (b"MAC \x96\x0f\0\0\x34\0", "Monkey's Audio"),
            (b"MACF\x96\x0f\0\0\x34\0", "Monkey's Audio"),
            (b"wvpk\x90\x32\0\0\x10\x04", "WavPack"),
            (b"OFR \x0f\0\0\0\0\0", "OptimFROG"),
            (b"tBaK\x01\x0a\0\0\0\0", "TAK"),
            (b"OSQ \x30\0\0\0\x01\0", "OSQ"),
            (b"LPAC\x07\0\0\0\0\0", "LPAC"),
        ] {
            let error = reject_undecodable_container(&head[..]).unwrap_err();
            assert!(error.contains(name), "{error}");
            assert!(error.len() <= 80, "the toast cuts this off: {error}");
        }
    }

    #[test]
    fn looks_behind_an_id3v2_tag() {
        // 200 is past seven bits, so a size read as a plain integer misses.
        let data = with_id3v2(200, b"MAC \x96\x0f");
        assert!(reject_undecodable_container(data.as_slice()).is_err());

        let mut with_footer = with_id3v2(200, b"3DI\x04\x00\x10\0\0\x01\x48MAC \x96\x0f");
        with_footer[5] = 0x10;
        assert!(reject_undecodable_container(with_footer.as_slice()).is_err());

        let data = with_id3v2(200, b"\xff\xfb\x90\x00");
        assert_eq!(reject_undecodable_container(data.as_slice()), Ok(()));
    }

    #[test]
    fn lets_everything_else_through() {
        let mut magic_later_on = b"RIFF\x24\0\0\0WAVEfmt ".to_vec();
        magic_later_on.extend_from_slice(b"MAC wvpk");
        for data in [
            &magic_later_on[..],
            b"fLaC\0\0\0\x22\0\0",
            b"MAC ",
            b"",
            // A tag that claims more than the file holds.
            b"ID3\x04\0\0\0\0\x10\0MAC ",
        ] {
            assert_eq!(reject_undecodable_container(data), Ok(()));
        }
    }
}
