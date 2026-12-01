"""Digitally sign the CV PDFs so that any change to them shows.

Each PDF is *certified* (the first signature, with "no changes allowed"): a PDF
reader shows who signed it, and flags the signature as broken as soon as anyone
edits the file. The visible signature fills the empty box that LaTeX leaves at
the end of the CV (`\\cvsignatureblock` in resources/header.tex).

The private key never goes into the repository. It is read from, in order:

1. the `CV_SIGNING_KEY` and `CV_SIGNING_CERT` environment variables (PEM text),
   which is how the GitHub workflow gets them, from the repository secrets;
2. `key.pem` and `cert.pem` in `~/.config/omarabedelkader-cv-signing/`
   (or in the folder named by `CV_SIGNING_DIR`).

When neither exists on your own computer, a new key and a self-signed
certificate are created there once. Keep a backup of that folder: a new key
means a new certificate, and older PDFs then show a different signer key.
In CI without the secrets, the PDFs are built unsigned and say nothing about a
signature.
"""
from __future__ import annotations

import datetime
import hashlib
import io
import os
from functools import lru_cache
from pathlib import Path

SIGNER_NAME = "Omar AbedelKader"
SITE_URL = "https://www.omarabedelkader.com"
FIELD_NAME = "CVSignature"
STAMP_FONT_SIZE = 8
SIGNING_DIR = Path(
    os.environ.get("CV_SIGNING_DIR") or Path.home() / ".config" / "omarabedelkader-cv-signing"
)
KEY_FILE = SIGNING_DIR / "key.pem"
CERT_FILE = SIGNING_DIR / "cert.pem"


def _create_key_pair() -> None:
    from cryptography import x509
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import ec
    from cryptography.x509.oid import ExtendedKeyUsageOID, NameOID

    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([
        x509.NameAttribute(NameOID.COMMON_NAME, SIGNER_NAME),
        x509.NameAttribute(NameOID.COUNTRY_NAME, "FR"),
    ])
    now = datetime.datetime.now(datetime.timezone.utc)
    certificate = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=5))
        .not_valid_after(now + datetime.timedelta(days=365 * 10))
        .add_extension(x509.SubjectAlternativeName([x509.UniformResourceIdentifier(SITE_URL)]), critical=False)
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(
            x509.KeyUsage(
                digital_signature=True, content_commitment=True, key_encipherment=False,
                data_encipherment=False, key_agreement=False, key_cert_sign=False,
                crl_sign=False, encipher_only=False, decipher_only=False,
            ),
            critical=True,
        )
        .add_extension(x509.ExtendedKeyUsage([ExtendedKeyUsageOID.EMAIL_PROTECTION]), critical=False)
        .sign(key, hashes.SHA256())
    )

    SIGNING_DIR.mkdir(parents=True, exist_ok=True)
    SIGNING_DIR.chmod(0o700)
    KEY_FILE.write_bytes(key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ))
    KEY_FILE.chmod(0o600)
    CERT_FILE.write_bytes(certificate.public_bytes(serialization.Encoding.PEM))
    print(f"Created a CV signing key and certificate in {SIGNING_DIR} (keep a backup of this folder).")


def _key_material() -> tuple[bytes, bytes] | None:
    key_pem = os.environ.get("CV_SIGNING_KEY", "").strip()
    cert_pem = os.environ.get("CV_SIGNING_CERT", "").strip()
    if key_pem and cert_pem:
        return key_pem.encode(), cert_pem.encode()
    if not (KEY_FILE.exists() and CERT_FILE.exists()):
        if os.environ.get("CI"):
            return None
        _create_key_pair()
    return KEY_FILE.read_bytes(), CERT_FILE.read_bytes()


@lru_cache(maxsize=1)
def signer():
    """The pyHanko signer, or None when no key is available (CI without secrets)."""
    material = _key_material()
    if material is None:
        print("CV signing: no key (CV_SIGNING_KEY / CV_SIGNING_CERT); the PDFs are not signed.")
        return None
    from pyhanko.keys import load_certs_from_pemder_data, load_private_key_from_pemder_data
    from pyhanko.sign import signers
    from pyhanko_certvalidator.registry import SimpleCertificateStore

    key_pem, cert_pem = material
    certificate = next(iter(load_certs_from_pemder_data(cert_pem)))
    return signers.SimpleSigner(
        signing_cert=certificate,
        signing_key=load_private_key_from_pemder_data(key_pem, passphrase=None),
        cert_registry=SimpleCertificateStore.from_certs([certificate]),
    )


def certificate_pem() -> bytes | None:
    material = _key_material()
    return material[1] if material else None


def certificate_fingerprint() -> str | None:
    """SHA-256 of the certificate, as `AB:CD:...`, the way PDF readers show it."""
    from cryptography import x509
    from cryptography.hazmat.primitives.serialization import Encoding

    pem = certificate_pem()
    if pem is None:
        return None
    der = x509.load_pem_x509_certificate(pem).public_bytes(Encoding.DER)
    digest = hashlib.sha256(der).hexdigest().upper()
    return ":".join(digest[i:i + 2] for i in range(0, len(digest), 2))


def sign_pdf(pdf_path: Path, language: str) -> bool:
    """Certify `pdf_path` in place. Returns False when there is no key."""
    active = signer()
    if active is None:
        return False
    from pyhanko import stamp
    from pyhanko.pdf_utils import text
    from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
    from pyhanko.sign import fields, signers

    if language == "fr":
        stamp_text = "Signé par %(signer)s\nle %(ts)s"
        reason = "CV officiel, publié sur www.omarabedelkader.com"
    else:
        stamp_text = "Signed by %(signer)s\non %(ts)s"
        reason = "Official CV, published at www.omarabedelkader.com"

    # pyHanko's built-in font: embedded TrueType fonts come out badly spaced here.
    box_style = text.TextBoxStyle(font_size=STAMP_FONT_SIZE, leading=STAMP_FONT_SIZE + 3)
    style = stamp.TextStampStyle(
        stamp_text=stamp_text,
        text_box_style=box_style,
        timestamp_format="%Y-%m-%d %H:%M %Z",
        border_width=0,
    )
    metadata = signers.PdfSignatureMetadata(
        field_name=FIELD_NAME,
        certify=True,
        docmdp_permissions=fields.MDPPerm.NO_CHANGES,
        reason=reason,
        location=SITE_URL,
        name=SIGNER_NAME,
    )

    source = io.BytesIO(pdf_path.read_bytes())
    output = io.BytesIO()
    signers.PdfSigner(metadata, signer=active, stamp_style=style).sign_pdf(
        IncrementalPdfFileWriter(source), output=output,
    )
    pdf_path.write_bytes(output.getvalue())
    return True
