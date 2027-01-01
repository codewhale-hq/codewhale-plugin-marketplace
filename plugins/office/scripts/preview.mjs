import {createHash} from "node:crypto";
import fs from "node:fs";
import path from "node:path";

function digest(file) {
  const hash = createHash("sha256");
  const buffer = Buffer.alloc(256 * 1024);
  const fd = fs.openSync(file, "r");
  try {
    let size;
    while ((size = fs.readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, size));
    return hash.digest("hex");
  } finally {
    fs.closeSync(fd);
  }
}

// Give the converter a private copy. Keep the output separate for each run so
// a failed or shorter render cannot reuse page images from a previous revision.
export function preview(input, destination, dpi, render) {
  const extension = path.extname(input).toLowerCase();
  if (![".pptx", ".xlsx", ".docx"].includes(extension) || !fs.statSync(input).isFile()) {
    throw new Error("preview needs a .pptx, .docx or .xlsx file");
  }
  if (!Number.isInteger(dpi) || dpi < 24 || dpi > 300) throw new Error("preview needs an integer DPI from 24 to 300");
  const sourceSha256 = digest(input);
  fs.mkdirSync(destination, {recursive: true});
  const dir = fs.mkdtempSync(path.join(path.resolve(destination), "preview-"));
  const copy = path.join(dir, "source" + extension);
  try {
    fs.copyFileSync(input, copy, fs.constants.COPYFILE_EXCL);
    fs.chmodSync(copy, 0o400);
    if (digest(copy) !== sourceSha256) throw new Error("The source changed while preparing the preview");
    const {pdf, pages, sheet} = render(copy, dir, dpi);
    if (!pages.length || [pdf, ...pages, ...(sheet ? [sheet] : [])].some(file => {
      const stat = fs.lstatSync(path.join(dir, file));
      return !stat.isFile() || !stat.size;
    })) throw new Error("Preview output is incomplete");
    if (digest(copy) !== sourceSha256) throw new Error("The converter changed its input copy");
    if (digest(input) !== sourceSha256) throw new Error("The source changed during preview. Run preview again.");
    const report = {readOnly: true, sourceUnchanged: true, sourceSha256, dpi, pdf, pages, contactSheet: sheet};
    fs.writeFileSync(path.join(dir, "preview.json"), JSON.stringify(report, null, 2) + "\n", {flag: "wx"});
    return {dir, ...report};
  } catch (error) {
    fs.rmSync(dir, {recursive: true, force: true});
    throw error;
  } finally {
    fs.rmSync(copy, {force: true});
  }
}
