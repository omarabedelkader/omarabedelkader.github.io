// Signs a small PDF with a throwaway key and checks the signature with Node's own crypto.
import { test } from "node:test";
import assert from "node:assert/strict";
import { X509Certificate, createHash, verify } from "node:crypto";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as asn1js from "asn1js";
import { PDFDocument } from "pdf-lib";
import * as pkijs from "pkijs";
import { temporaryFolder } from "./helpers.mjs";

test("a signed PDF certifies all of its bytes with the created key", async (t) => {
  const folder = temporaryFolder(t);
  for (const name of ["CV_SIGNING_KEY", "CV_SIGNING_CERT", "CI"]) delete process.env[name];
  process.env.CV_SIGNING_DIR = path.join(folder, "keys");
  const { signPdf } = await import("../build/cv-signing.mjs");

  const document = await PDFDocument.create();
  const page = document.addPage();
  const { context } = document;
  const widget = context.register(context.obj({
    Type: "Annot", Subtype: "Widget", FT: "Sig", Rect: [10, 10, 140, 37], F: 132, P: page.ref,
  }));
  const { PDFName, PDFString } = await import("pdf-lib");
  context.lookup(widget).set(PDFName.of("T"), PDFString.of("CVSignature"));
  page.node.set(PDFName.of("Annots"), context.obj([widget]));
  document.catalog.set(PDFName.of("AcroForm"), context.obj({ Fields: [widget], SigFlags: 3 }));
  const file = path.join(folder, "cv.pdf");
  writeFileSync(file, await document.save());
  assert.equal(await signPdf(file, "fr"), true);

  const bytes = readFileSync(file);
  const text = bytes.toString("latin1");
  const [start, length, next, rest] = /\/ByteRange \[(\d+) (\d+) (\d+) (\d+) *\]/.exec(text).slice(1).map(Number);
  assert.deepEqual([start, next + rest], [0, bytes.length]);
  assert.equal(text[length], "<");
  assert.equal(text[next - 1], ">");
  assert.match(text, /\/TransformMethod \/DocMDP[\s\S]*?\/P 1 /);

  const cms = asn1js.fromBER(Buffer.from(text.slice(length + 1, next - 1), "hex")).result;
  const signed = new pkijs.SignedData({ schema: new pkijs.ContentInfo({ schema: cms }).content });
  const [info] = signed.signerInfos;
  const digest = info.signedAttrs.attributes.find(({ type }) => type === "1.2.840.113549.1.9.4").values[0];
  const data = Buffer.concat([bytes.subarray(0, length), bytes.subarray(next)]);
  assert.deepEqual(Buffer.from(digest.valueBlock.valueHexView), createHash("sha256").update(data).digest());

  const certificate = new X509Certificate(readFileSync(path.join(folder, "keys", "cert.pem")));
  assert.ok(certificate.verify(certificate.publicKey));
  assert.equal(certificate.subject, "CN=Omar AbedelKader\nC=FR");
  assert.ok(verify("sha256", Buffer.from(info.signedAttrs.encodedValue), certificate.publicKey,
    Buffer.from(info.signature.valueBlock.valueHexView)));
  assert.equal(statSync(path.join(folder, "keys", "key.pem")).mode & 0o777, 0o600);
});
