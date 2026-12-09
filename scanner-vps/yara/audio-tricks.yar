// FloorTest's own YARA-X rules: the optional second check after ClamAV (RUNBOOK.md "Turn on YARA-X").
// They run on the original uploaded bytes (tracks, stems, artwork, Projects files), never on a converted copy.
// A match refuses the upload with the signature "YARA.<rule name>". Keep every rule narrow: a false match refuses a real
// track. Test any change with the runbook's YARA steps (a clean real track must still pass) before it goes live.

// A Windows program (MZ header pointing at a "PE" header) uploaded as a track, stem or picture. No audio or image
// format starts this way.
rule executable_upload_windows {
  condition:
    filesize > 0x40 and uint16(0) == 0x5A4D and
    uint32(0x3C) < filesize - 4 and uint32(uint32(0x3C)) == 0x00004550
}

// A Linux (ELF) or macOS (Mach-O, including universal) program uploaded as media.
rule executable_upload_unix {
  condition:
    uint32(0) == 0x464C457F or
    uint32(0) == 0xFEEDFACE or uint32(0) == 0xFEEDFACF or
    uint32(0) == 0xCEFAEDFE or uint32(0) == 0xCFFAEDFE or uint32be(0) == 0xCAFEBABE
}

// A script with a "#!" first line (shell, Python, ...) uploaded as media.
rule script_upload_shebang {
  condition:
    uint16(0) == 0x2123
}

// An audio file (WAV/RIFF, AIFF, FLAC, MP3 with ID3, Ogg, MP4/M4A) that also carries a Windows program inside it: the
// classic polyglot trick. The DOS stub text is 38 exact bytes, so real audio doesn't contain it by chance.
rule audio_with_embedded_windows_program {
  strings:
    $dos_stub = "This program cannot be run in DOS mode" ascii
  condition:
    (uint32(0) == 0x46464952 or uint32(0) == 0x4D524F46 or uint32(0) == 0x43614C66 or
     (uint16(0) == 0x4449 and uint8(2) == 0x33) or uint32(0) == 0x5367674F or uint32(4) == 0x70797466)
    and $dos_stub
}

// Script or command text hidden in an audio file's tags (ID3, RIFF INFO, Vorbis comments sit near the start), aimed at
// players or desk tools that render tags as web content. Only the first 1 MB is searched.
rule audio_tags_with_script {
  strings:
    $html_script = "<script" ascii wide nocase
    $js_url = "javascript:" ascii wide nocase
    $powershell = "powershell.exe" ascii wide nocase
    $cmd = "cmd.exe /c" ascii wide nocase
  condition:
    (uint32(0) == 0x46464952 or uint32(0) == 0x4D524F46 or uint32(0) == 0x43614C66 or
     (uint16(0) == 0x4449 and uint8(2) == 0x33) or uint32(0) == 0x5367674F or uint32(4) == 0x70797466)
    and any of them in (0..1048576)
}
