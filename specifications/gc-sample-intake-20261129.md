# GC sample intake usability

New sample collections now start with a name and the primary **Choose GC folders…**
action. Previously attached acquisitions and successful integrations remain available
under **Reuse saved samples (optional)**. They are no longer presented as prerequisites
for collecting new instrument data.

Original acquisitions use a native modal folder picker. It filters the current
directory by name and displays at most 25 acquisition rows per page in a bounded
list. Selection survives filtering, pagination, nested-folder browsing and device
changes. Already staged folders are marked and cannot be added twice. Cancel and
Escape discard unadded selections and restore focus to the opening button.

Acquisition checkboxes have an explicit horizontal layout, including wrapped names
on small screens. Ordinary directories are in a separate collapsed **Browse other
folders** section. Their controls say **Browse into …** and only read directory
metadata. The reported `GCFID_CHECKOUT` timestamps are part of real directory names
on the instrument storage device, not workflow commands. They are no longer mixed
into the selectable acquisition rows.

Folder selection updates the existing membership draft; the existing native review
and acceptance still own collection persistence. Browsing neither attaches an
acquisition nor runs an integration. Existing successful-result selection is retained.
The full-journey browser fixture was updated for the new controls.

Focused validation covers new-collection ordering, mixed saved/raw membership,
successful integrations only, read errors/retry, stale device reads, duplicate
prevention and selection across pages/filters/folders. Chromium checks use 1,201
acquisitions plus ten ordinary folders at 1440px, 390px and 320px, including long-name
checkbox geometry, modal focus, Escape/cancel, membership payloads and no scientific
writes. The saved six-board analysis browser checks also pass. These are focused
regressions, not a new full-workflow qualification campaign.

Results: 20 app tests, 19 focused server tests and six Chromium cases pass. The app
and browser checks also pass on the integration checkout with all 22 existing local
files preserved byte for byte. App typechecking retains the ten unrelated baseline
errors and reports none in changed files. [Validation logs and live readback](evidence/gc-sample-intake-20261129/)
are retained with this change.

Live inspection opened the picker against the original task's `machine1` storage
listing at desktop and phone widths, filtered acquisition names and cancelled.
The `202610-Butters` collection name, frozen standard revision and all action working
values remain unchanged. No acquisition attachment, scientific save or integration
was invoked.
