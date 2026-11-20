# Device handoff repair

The same user on the same app server must resume the current workspace, active
route and selected AI conversation when opening or returning to another device.
Existing explicit shared workspace links still win their initial load. An
automatically written workspace URL is session state, not a pinned shared link.

The existing lab-session document remains the persistence contract. Add only
optional route and per-tab conversation bindings to that YAML schema; retain
legacy session and workstate documents. The chat binding contains endpoint,
scope and thread identifier, never a copied transcript. Preserve unrelated tabs,
local navigation history on unchanged reads, and in-flight local edits. Do not
echo remote adoption into another write or remount an unchanged conversation.

Startup reads finish before cached tabs can overwrite newer server state. Focus
and visible-page restoration attach to the saved active route. Resolve session
identity through the same identity service as record/chat APIs, including token
precedence. Existing raw-header fallback remains for compatibility harnesses.

Verify delayed boot reads, auto-generated URL changes, focus navigation, stale
phone caches, unchanged focus reads, local-edit races, identity equivalence and
selected thread restoration. Exercise two isolated browser contexts with real
session persistence. Keep live user sessions backed up; migrate only the current
single-user appliance's newer legacy default session when necessary.
