# Local MAFFT for DNA alignment

The focused journey starts at `/ingestion/dna` (choose a project), or
`/ingestion/dna/<studyId>`. Import reviewed FASTA records, review and accept the
collection, then press **Run MAFFT**. Collection and alignment URLs reopen saved
immutable records. Navigating or reloading never starts another analysis.

The OS recovery installation uses the vendor's portable MAFFT 7.526 package:
<https://mafft.cbrc.jp/alignment/software/linuxportable.html>.
Downloaded archive SHA-256:
`bf59d016f1b2030bc7fc83b7715ae1f0823570de3bd059c26eb522a72f9c2952`.
This is the checksum of the downloaded release used in validation, not a vendor
signature.

Installed executable on computable:
`/home/brad/.local/state/computable-sequence-tools/mafft-linux64/mafft.bat`.
The entire `mafft-linux64` directory must remain together; the launcher uses its
adjacent binaries. The endpoint records the absolute path, launcher checksum,
verified version, thread count and timeout. Existing endpoint inspection rechecks
these at execution. The launcher checksum does not attest every adjacent binary;
use a container pinned by digest if a fully packaged engine identity is required.

To restore this release without system installation:

```sh
mkdir -p "$HOME/.local/state/computable-sequence-tools"
curl --fail --location https://mafft.cbrc.jp/alignment/software/mafft-7.526-linux.tgz \
  -o "$HOME/.local/state/computable-sequence-tools/mafft-7.526-linux.tgz"
sha256sum "$HOME/.local/state/computable-sequence-tools/mafft-7.526-linux.tgz"
# Verify the archive checksum before extraction.
tar -xzf "$HOME/.local/state/computable-sequence-tools/mafft-7.526-linux.tgz" \
  -C "$HOME/.local/state/computable-sequence-tools"
"$HOME/.local/state/computable-sequence-tools/mafft-linux64/mafft.bat" --version
```

In **Sequences → Setup**, configure a local MAFFT endpoint with this executable,
read its checksum, and **Verify and save endpoint**. This is per data workspace;
the four development ports may use separate record stores. No PATH or desktop
configuration change is required.

The optional real-engine tests run with:

```sh
CL_TEST_MAFFT="$HOME/.local/state/computable-sequence-tools/mafft-linux64/mafft.bat" \
  npm run test:run -w server -- src/sequences/AlignmentWorkspace.test.ts src/sequences/SequenceService.test.ts
```
