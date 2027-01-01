import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {preview} from "../scripts/preview.mjs";

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "office-preview-"));
  t.after(() => fs.rmSync(root, {recursive: true, force: true}));
  const source = path.join(root, "Sample #1.pptx");
  fs.writeFileSync(source, "original");
  return {source, destination: path.join(root, "previews")};
}

// Substitute the platform renderer to exercise the file lifecycle without
// installing LibreOffice, Poppler or ImageMagick on every test host.
function render(copy, dir, dpi) {
  assert.equal(fs.readFileSync(copy, "utf8"), "original");
  assert.equal(fs.statSync(copy).mode & 0o200, 0);
  assert.equal(dpi, 60);
  const pages = ["page-1.png"];
  const pdf = "source.pdf";
  for (const name of [pdf, ...pages]) fs.writeFileSync(path.join(dir, name), "preview");
  return {pages, pdf, sheet: null};
}

test("read-only preview uses a fresh copy each time and records the original revision", t => {
  const {source, destination} = fixture(t);
  const a = preview(source, destination, 60, render);
  const b = preview(source, destination, 60, render);
  assert.notEqual(a.dir, b.dir);
  assert.equal(fs.readFileSync(source, "utf8"), "original");
  for (const result of [a, b]) {
    assert.deepEqual(fs.readdirSync(result.dir).sort(), ["page-1.png", "preview.json", "source.pdf"]);
    const info = JSON.parse(fs.readFileSync(path.join(result.dir, "preview.json")));
    assert.equal(info.readOnly, true);
    assert.equal(info.sourceUnchanged, true);
    assert.equal(info.sourceSha256, createHash("sha256").update("original").digest("hex"));
    assert.deepEqual(info.pages, ["page-1.png"]);
  }
});

test("a changed source fails the check without overwriting the new revision", t => {
  const {source, destination} = fixture(t);
  assert.throws(() => preview(source, destination, 60, (...args) => {
    fs.writeFileSync(source, "new revision");
    return render(...args);
  }), /source changed/);
  assert.equal(fs.readFileSync(source, "utf8"), "new revision");
  assert.deepEqual(fs.readdirSync(destination), []);
});

test("failed and partial conversions leave prior previews intact and no input copies", t => {
  const {source, destination} = fixture(t);
  const completed = preview(source, destination, 60, render);
  assert.throws(() => preview(source, destination, 60, () => { throw Error("conversion failed"); }), /conversion failed/);
  assert.throws(() => preview(source, destination, 60, () => ({pages: []})), /incomplete/);
  assert.deepEqual(fs.readdirSync(destination), [path.basename(completed.dir)]);
  assert.throws(() => preview(source, destination, 600, render), /DPI/);
});
