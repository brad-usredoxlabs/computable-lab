# CL Gather for Chromium

This unpacked Manifest V3 extension targets the local CL site at `http://computable:5223`. It has no build step.

## Install

1. Open `chrome://extensions`, enable Developer mode and click **Load unpacked**.
2. Choose the `chromium-gather` directory containing `manifest.json`. Leave it in place. Pin **CL Gather** in the extensions menu.
3. Reload open CL tabs. Use **Reload** on the extension card after changing extension files.

## Bring back a paper

In a Gather batch, click **Open original article**. Click the extension on the publisher page, or follow the PDF and invoke it there. Check the files you want. For **Current PDF**, the extension tries the original tab’s HTTP cache first (complete PDFs up to 40 MiB), then tries a browser download. If the publisher declines the request, save the PDF in Chromium and drop it into the extension window. Choosing a local PDF automatically deselects **Current PDF**. For other links, uncheck the failed link and choose the downloaded copy under **Add downloaded files**. Multiple files are supported.

**Review in Gather** opens a fresh CL tab. Verify the related paper and choose **Full text for this paper** for the main PDF. Confirm any suggested supplements. Leave unrelated material as **Separate source**. Click **Gather**. Keep the tab open until file transfer finishes. CL queues processing and notifies you when it finishes.

The original batch and project are inherited when accessible. Use **Keep separate** to drop that relationship. If a browser opens a PDF without passing tab context, select **Link to a recent paper** on the review screen. An independent capture is also fine.

## Print to Gather

If the PDF viewer shows the paper but another request returns HTML, print the open document.

1. On the computer running Chromium, create a dedicated folder such as `~/Downloads/CL-Gather`. In CL **Settings → Gather folder → Choose folder in CL Gather**, click **Choose folder** and select it. You can also use **Extension options**. Chromium saves the read-only folder handle in this extension profile and may ask again for permission. **Forget folder** clears the selection.
2. Open the paper from Gather, follow the PDF, then click **CL Gather → Print to Gather**. If print preview does not open, use **Ctrl+P** in the PDF tab. Check the pages, select **Save as PDF**, and save into the chosen folder. Chromium controls the save destination.
3. Keep the extension window open. It checks the top level of the folder for new or replaced PDFs for up to five minutes. **Stop waiting** or closing the window ends the check. If several PDFs appear, choose the right one. No files are moved or deleted.
4. Check the filename and click **Review in Gather**. Verify the paper and role, then click **Gather**. CL records that the PDF was printed. A print may lose links, metadata or annotations. The folder stays local even when CL runs on another machine. Only selected files travel to CL.

## Other captures

Invoke CL Gather on an ordinary page to save selected text, readable page text, a DOI, a link, or files. Page text is a plain-text snapshot capped at one million characters. Review it for sensitive material. Web captures omit query parameters and fragments from source URLs, which can make some source links incomplete. File transfers are limited to 100 items and 128 MiB total. Paper PDFs and individual supplements are limited to 50 MiB. Supplement storage defaults to 24 files and 128 MiB per paper. CL saves the original supplement bytes without unpacking them.

## Boundaries

The extension reads the active page on invocation. A content script on the CL host handles normal clicks on marked Gather source links. It keeps only the batch ID and item ID in tab-scoped Chromium session storage. It does not collect browsing history or export cookies. Chromium may prompt for access to selected HTTPS file hosts. File retrieval uses the browser's permitted session and may still be refused by the site. Only capture material you have permission to save.

The receiver checks the extension origin, opener window and a single-use nonce. CL handles its own sign-in, access checks, transfer queue and review. No CL session key is stored by the extension. The manifest public key stabilizes the unpacked extension ID. Keep the receiver in `app/src/gather/browserCapture.ts` and the extension origin in sync if repackaging.

## Verification

From the repository root, with the UI running, execute `node scripts/test-chromium-gather.cjs`. The test launches a disposable Chromium profile with a fixture host grant and intercepts API submissions. It exercises the departure, review, source metadata and binary transfer. The PaperSourceWorkbench test suite separately covers the Gather HTTP endpoints against a temporary record store.

Run `node scripts/test-chromium-pdf.cjs` with OpenSSL and Chromium installed to check cached and uncached PDFs against a temporary HTTPS server that rejects repeat requests.

Run `node scripts/test-chromium-print.cjs` with Chromium, OpenSSL and pdftotext installed. It exercises native Save as PDF in a disposable profile, substitutes a browser-private directory for the interactive picker and checks the printed bytes and acquisition method.
