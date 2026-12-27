# 0023 Files and their storage

## Context

M08 adds JPEG, PNG and PDF files to records. The PRD gives the upload API, content-addressed originals and publication by rename, and leaves cardinality, quotas, disk thresholds, quarantine and previews open. The owner settled those on 2026-12-27.

## Decision

A capture, note or task holds up to 10 files of 25 MiB each. `records` owns the file rows; `Infrastructure` owns the disk. Files live under `Data:Directory/files/{installation}` (or `Files:Directory`), as `staging`, `blobs/{xx}/{sha256}`, `previews` and `quarantine`, so that a host pointed at another database never touches them.

A file is first declared (ID, name, type, size, digest) by `capture.create` or `attachment.add`, and is `pending`. Text is saved whether or not the bytes ever arrive. Bytes then come in parts of at most 4 MiB through `/uploads`, and `complete` joins them, verifies the digest, inspects the file, renames it into place and only then marks it `ready`. A read reports `ready` only while the bytes are there at the right length, and `missing` otherwise.

A file that fails inspection (contents not matching the type, damaged, over 100 million pixels) is quarantined: the owner can download it or delete it for good. A password-protected PDF is accepted without a preview. Inspection is counted before it starts, so a file that stops the host twice is quarantined unread; a failure the host survives gives the count back.

Removing a file keeps its row and bytes, so it can be put back; purge is M11. A daily sweep removes uploads untouched for 7 days, and unreferenced blobs, previews and quarantine files older than 24 hours. An `IBlobHold` stops it, for backups.

Limits: a total cap (50 GiB, changeable on the web) and a free-space reserve (`Files:ReserveBytes`, 5 GiB), both checked when an upload is reserved. Below `Files:CriticalBytes` (1 GiB) the host only reads: commands answer `storage.critical` except ones that free space or end access. The PRD's streaming export in that state moved to M13.

Originals are plain files; disk encryption protects them, and backups (M12) are encrypted. Previews are JPEGs made with SkiaSharp (MIT) and PDFium through PDFtoImage (MIT, PDFium Apache-2.0). They carry no metadata and can always be remade.

## Alternatives

One file per capture (the narrowest reading of the PRD); rejecting failed files outright; encrypting each file with a host key; a separate files module, which the single search source and the capture command would have had to reach into.

## Consequences

The PRD's "per capture" limit is read as per file. Inspection runs in the host process: a fault in a native decoder can stop it once or twice before the file is set aside. The free space measured is that of the files folder, not of the database's disk. A restored older database could see newer blobs as unreferenced; M12 must hold the sweep.
