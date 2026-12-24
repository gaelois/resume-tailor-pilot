import { extensionApi, getSessionAuth } from "../../src/lib/api";

async function loadPdfPreview() {
  const status = document.getElementById("status");
  const params = new URLSearchParams(window.location.search);
  const resumeId = params.get("resumeId");
  const versionId = params.get("versionId") || undefined;

  if (!resumeId) {
    if (status) {
      status.textContent = "This preview link is missing a resume.";
      status.classList.add("error");
    }
    return;
  }

  try {
    const auth = await getSessionAuth();
    if (!auth?.accessToken) {
      throw new Error("Sign in to the extension to preview this resume.");
    }

    const { blob, filename } = await extensionApi.getTailoredResumePdf(resumeId, versionId);
    const url = URL.createObjectURL(blob);

    document.title = filename;
    document.body.innerHTML = "";
    const frame = document.createElement("iframe");
    frame.src = url;
    frame.title = filename;
    document.body.appendChild(frame);
  } catch (err) {
    if (status) {
      status.textContent = err instanceof Error ? err.message : String(err);
      status.classList.add("error");
    }
  }
}

void loadPdfPreview();
