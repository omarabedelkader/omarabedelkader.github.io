// Digitally sign the CV PDFs so that any change to them shows.
//
// Each PDF is *certified* (the first signature, with "no changes allowed"): a PDF
// reader shows who signed it, and flags the signature as broken as soon as anyone
// edits the file. The visible signature fills the empty box that LaTeX leaves at
// the end of the CV (`\cvsignatureblock` in resources/header.tex).
//
// The private key never goes into the repository. It is read from, in order:
//
// 1. the `CV_SIGNING_KEY` and `CV_SIGNING_CERT` environment variables (PEM text),
//    which is how the GitHub workflow gets them, from the repository secrets;
// 2. `key.pem` and `cert.pem` in `~/.config/omarabedelkader-cv-signing/`
//    (or in the folder named by `CV_SIGNING_DIR`).
//
// When neither exists on your own computer, a new key and a self-signed
// certificate are created there once. Keep a backup of that folder: a new key
// means a new certificate, and older PDFs then show a different signer key.
// In CI without the secrets, the PDFs are built unsigned and say nothing about a
// signature.
import {
  X509Certificate, createHash, createPrivateKey, randomBytes, webcrypto,
} from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import * as asn1js from "asn1js";
import {
  PDFArray, PDFDict, PDFDocument, PDFHexString, PDFInvalidObject, PDFName, StandardFonts,
} from "pdf-lib";
import * as pkijs from "pkijs";

const SIGNER_NAME = "Omar AbedelKader";
const SITE_URL = "https://www.omarabedelkader.com";
const FIELD_NAME = "CVSignature";
const STAMP_FONT_SIZE = 5;
const STAMP_LEADING = 7;
// Room for the signature, in bytes: it takes about 1,050.
const SIGNATURE_SIZE = 4096;

const signingDir = () => process.env.CV_SIGNING_DIR || path.join(os.homedir(), ".config", "omarabedelkader-cv-signing");

const engine = new pkijs.CryptoEngine({ name: "node", crypto: webcrypto });

async function createKeyPair(keyFile, certFile) {
  const { privateKey, publicKey } = await webcrypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const certificate = new pkijs.Certificate({ version: 2 });
  const serial = randomBytes(20);
  serial[0] = (serial[0] & 0x3f) | 0x40; // Positive, and never a leading zero.
  certificate.serialNumber = new asn1js.Integer({ valueHex: serial });
  const nameParts = [
    new pkijs.AttributeTypeAndValue({ type: "2.5.4.3", value: new asn1js.Utf8String({ value: SIGNER_NAME }) }),
    new pkijs.AttributeTypeAndValue({ type: "2.5.4.6", value: new asn1js.PrintableString({ value: "FR" }) }),
  ].map((part) => new asn1js.Set({ value: [part.toSchema()] }));
  // Read back from its encoding: built directly, pkijs would merge both parts into one.
  const name = pkijs.RelativeDistinguishedNames.fromBER(new asn1js.Sequence({ value: nameParts }).toBER());
  certificate.subject = name;
  certificate.issuer = name;
  const now = Date.now();
  certificate.notBefore.value = new Date(now - 5 * 60_000);
  certificate.notAfter.value = new Date(now + 3650 * 86_400_000);

  const extension = (extnID, critical, value) =>
    new pkijs.Extension({ extnID, critical, extnValue: value.toBER(), parsedValue: value });
  certificate.extensions = [
    // Subject alternative name: the website.
    extension("2.5.29.17", false, new pkijs.GeneralNames({
      names: [new pkijs.GeneralName({ type: 6, value: SITE_URL })],
    }).toSchema()),
    // Basic constraints: not a certificate authority.
    extension("2.5.29.19", true, new pkijs.BasicConstraints({ cA: false }).toSchema()),
    // Key usage: digital signature and content commitment (the two highest bits).
    extension("2.5.29.15", true, new asn1js.BitString({ valueHex: new Uint8Array([0b1100_0000]), unusedBits: 6 })),
    // Extended key usage: email protection, which PDF readers accept for documents.
    extension("2.5.29.37", false, new pkijs.ExtKeyUsage({ keyPurposes: ["1.3.6.1.5.5.7.3.4"] }).toSchema()),
  ];
  await certificate.subjectPublicKeyInfo.importKey(publicKey, engine);
  await certificate.sign(privateKey, "SHA-256", engine);

  const pem = (label, der) =>
    `-----BEGIN ${label}-----\n${Buffer.from(der).toString("base64").match(/.{1,64}/g).join("\n")}\n-----END ${label}-----\n`;
  mkdirSync(signingDir(), { recursive: true });
  chmodSync(signingDir(), 0o700);
  writeFileSync(keyFile, pem("PRIVATE KEY", await webcrypto.subtle.exportKey("pkcs8", privateKey)), { mode: 0o600 });
  writeFileSync(certFile, pem("CERTIFICATE", certificate.toSchema().toBER()));
  console.log(`Created a CV signing key and certificate in ${signingDir()} (keep a backup of this folder).`);
}

async function loadSigner() {
  let key = (process.env.CV_SIGNING_KEY ?? "").trim();
  let certificate = (process.env.CV_SIGNING_CERT ?? "").trim();
  if (!key || !certificate) {
    const keyFile = path.join(signingDir(), "key.pem");
    const certFile = path.join(signingDir(), "cert.pem");
    if (!existsSync(keyFile) || !existsSync(certFile)) {
      if (process.env.CI) {
        console.log("CV signing: no key (CV_SIGNING_KEY / CV_SIGNING_CERT); the PDFs are not signed.");
        return null;
      }
      // Never overwrite half of an existing pair: a lost key cannot be recovered.
      if (existsSync(keyFile) || existsSync(certFile)) {
        throw new Error(`${signingDir()}: key.pem and cert.pem must both be there (or neither, to create a new pair)`);
      }
      await createKeyPair(keyFile, certFile);
    }
    key = readFileSync(keyFile, "utf8");
    certificate = readFileSync(certFile, "utf8");
  }
  const x509Certificate = new X509Certificate(certificate);
  const privateKey = createPrivateKey(key);
  if (privateKey.asymmetricKeyDetails?.namedCurve !== "prime256v1") {
    throw new Error("CV signing: the key must be an EC key on the P-256 curve");
  }
  if (!x509Certificate.checkPrivateKey(privateKey)) {
    throw new Error("CV signing: the certificate does not belong to the private key");
  }
  return { privateKey, certificate: x509Certificate, certificatePem: certificate.trimEnd() + "\n" };
}

let loading;
/** The signing key and certificate, or null when no key is available (CI without secrets). */
export const signer = () => (loading ??= loadSigner());

/** SHA-256 of a certificate, as `AB:CD:...`, the way PDF readers show it. */
export const certificateFingerprint = (pem) => new X509Certificate(pem).fingerprint256;

/** The detached CMS signature (DER) of `data`. */
async function cmsSignature(data, { privateKey, certificate }, signingTime) {
  const key = await webcrypto.subtle.importKey(
    "pkcs8", privateKey.export({ type: "pkcs8", format: "der" }), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const signingCertificate = pkijs.Certificate.fromBER(certificate.raw);
  const sha256 = (bytes) => createHash("sha256").update(bytes).digest();
  const attribute = (type, value) => new pkijs.Attribute({ type, values: [value] });
  // ESSCertIDv2: names the exact certificate, so another one with the same key cannot replace it.
  const certificateId = new asn1js.Sequence({ value: [
    new asn1js.Sequence({ value: [
      new asn1js.Sequence({ value: [new asn1js.OctetString({ valueHex: sha256(certificate.raw) })] }),
    ] }),
  ] });

  const signedData = new pkijs.SignedData({
    version: 1,
    encapContentInfo: new pkijs.EncapsulatedContentInfo({ eContentType: "1.2.840.113549.1.7.1" }),
    signerInfos: [new pkijs.SignerInfo({
      version: 1,
      sid: new pkijs.IssuerAndSerialNumber({
        issuer: signingCertificate.issuer, serialNumber: signingCertificate.serialNumber,
      }),
      signedAttrs: new pkijs.SignedAndUnsignedAttributes({ type: 0, attributes: [
        attribute("1.2.840.113549.1.9.3", new asn1js.ObjectIdentifier({ value: "1.2.840.113549.1.7.1" })),
        attribute("1.2.840.113549.1.9.5", new asn1js.UTCTime({ valueDate: signingTime })),
        attribute("1.2.840.113549.1.9.4", new asn1js.OctetString({ valueHex: sha256(data) })),
        attribute("1.2.840.113549.1.9.16.2.47", certificateId),
      ] }),
    })],
    certificates: [signingCertificate],
  });
  await signedData.sign(key, 0, "SHA-256", data, engine);
  const content = new pkijs.ContentInfo({
    contentType: "1.2.840.113549.1.7.2", content: signedData.toSchema(true),
  });
  return Buffer.from(content.toSchema().toBER());
}

const pad = (number) => String(number).padStart(2, "0");

/** The visible stamp, drawn in the box LaTeX left empty. */
async function stamp(pdf, widget, lines) {
  const [left, bottom, right, top] = widget.lookup(PDFName.of("Rect"), PDFArray).asArray().map((n) => n.asNumber());
  const [width, height] = [right - left, top - bottom];
  const font = await pdf.embedFont(StandardFonts.Courier);
  const x = (width - Math.max(...lines.map((line) => font.widthOfTextAtSize(line, STAMP_FONT_SIZE)))) / 2;
  const y = (height + STAMP_LEADING * (lines.length - 2)) / 2 + 1;
  const text = lines.map((line) => `${font.encodeText(line)} Tj T*`).join(" ");
  const appearance = pdf.context.stream(
    `q BT /F1 ${STAMP_FONT_SIZE} Tf ${STAMP_LEADING} TL ${x.toFixed(2)} ${y.toFixed(2)} Td ${text} ET Q`,
    { Type: "XObject", Subtype: "Form", BBox: [0, 0, width, height], Resources: { Font: { F1: font.ref } } });
  widget.set(PDFName.of("AP"), pdf.context.obj({ N: pdf.context.register(appearance) }));
}

/** Certify the PDF file in place. Returns false when there is no key. */
export async function signPdf(pdfPath, language) {
  const active = await signer();
  if (!active) return false;
  const now = new Date();
  now.setUTCMilliseconds(0);
  const [year, ...rest] = [
    now.getUTCFullYear(), now.getUTCMonth() + 1, now.getUTCDate(),
    now.getUTCHours(), now.getUTCMinutes(), now.getUTCSeconds(),
  ];
  const [month, day, hour, minute, second] = rest.map(pad);
  const date = `${year}-${month}-${day} ${hour}:${minute} UTC`;
  const french = language === "fr";

  const pdf = await PDFDocument.load(readFileSync(pdfPath), { updateMetadata: false });
  const { context, catalog } = pdf;
  const form = catalog.lookup(PDFName.of("AcroForm"), PDFDict);
  const widget = form.lookup(PDFName.of("Fields"), PDFArray).asArray().map((ref) => context.lookup(ref, PDFDict))
    .find((field) => field.lookup(PDFName.of("T"))?.decodeText() === FIELD_NAME);
  if (!widget) throw new Error(`${pdfPath}: no ${FIELD_NAME} field to sign`);

  // ByteRange and Contents are filled in once the file's layout is known; the
  // placeholders keep their exact length.
  const rangePlaceholder = `/ByteRange [${" ".repeat(48)}]`;
  const contentsPlaceholder = `<${"0".repeat(SIGNATURE_SIZE * 2)}>`;
  const text = (value) => PDFHexString.fromText(value).toString();
  // As raw bytes, the dictionary stays readable in the file; pdf-lib would pack
  // an ordinary object into a compressed stream, where it could not be filled in.
  const signature = context.register(PDFInvalidObject.of(Buffer.from([
    "<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached",
    rangePlaceholder,
    `/Contents ${contentsPlaceholder}`,
    `/M (D:${year}${month}${day}${hour}${minute}${second}Z)`,
    `/Name ${text(SIGNER_NAME)}`,
    `/Location ${text(SITE_URL)}`,
    `/Reason ${text(french
      ? "CV officiel, publié sur www.omarabedelkader.com"
      : "Official CV, published at www.omarabedelkader.com")}`,
    // P 1: no change is allowed after this signature.
    "/Reference [<< /Type /SigRef /TransformMethod /DocMDP",
    "/TransformParams << /Type /TransformParams /V /1.2 /P 1 >> >>] >>",
  ].join("\n"), "latin1")));
  widget.set(PDFName.of("V"), signature);
  catalog.set(PDFName.of("Perms"), context.obj({ DocMDP: signature }));
  await stamp(pdf, widget, french
    ? [`Signé par ${SIGNER_NAME}`, `le ${date}`]
    : [`Signed by ${SIGNER_NAME}`, `on ${date}`]);

  const bytes = Buffer.from(await pdf.save({ updateFieldAppearances: false }));
  const start = bytes.indexOf(contentsPlaceholder);
  const end = start + contentsPlaceholder.length;
  const rangeStart = bytes.indexOf(rangePlaceholder);
  if (start === -1 || rangeStart === -1) throw new Error(`${pdfPath}: the signature placeholder was not written`);
  bytes.write(`/ByteRange [${`0 ${start} ${end} ${bytes.length - end}`.padEnd(48)}]`, rangeStart, "latin1");

  const signed = await cmsSignature(Buffer.concat([bytes.subarray(0, start), bytes.subarray(end)]), active, now);
  if (signed.length > SIGNATURE_SIZE) throw new Error("The signature does not fit in its placeholder");
  bytes.write(signed.toString("hex"), start + 1, "latin1");
  writeFileSync(pdfPath, bytes);
  return true;
}
