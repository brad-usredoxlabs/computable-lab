# Inspecting a local chat request

On a trusted lab installation, enable `liveQwenOutput` for the local OpenAI-compatible Qwen profile and set the API service environment variable `CL_PROMPT_INSPECTORS` to a comma-separated list of authorized actor IDs. Restart the API after configuration changes. The default list is empty. Access relies on the installation’s existing user identity checks. Only enable this on a deployment where those identities are trusted.

Open **Prompt inspector** below the assistant response before sending the next message. Each numbered request shows the model, stage, and prompt size. Expand a section to see its source and text. For a revision, compare **Previous draft**, **Clarification answers and preservation rule** and **Held draft** when present. Check **Corpus examples** to see what was actually inserted. A new attempt can contain additional instructions, history or tool results.

**Copy request JSON** copies the serialized HTTP body sent to the model, including tools and generation settings. **Copy diagnostics** adds section labels, offsets and estimated costs. The inspector excludes transport headers. The body can contain confidential records, attachments and earlier messages. Review before sharing. CL keeps the inspector in browser memory until the next send or reload. It does not save these frames to chat history, the corpus or standard chat exports.

The total comes from provider prompt usage when available. A leading ≈ indicates an estimate based on four characters per token. Section estimates exclude the provider’s chat template and can differ substantially for code or multilingual text. CL makes no extra inference or tokenizer requests. Deterministic responses that skip inference have no request to inspect.
