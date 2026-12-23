import QRCode from "qrcode";

// Opens a new email to this address.
const content = "mailto:omar.abedelkader@inria.fr";
const output = "qrcode_email.png";

// `scale` is the size of a module in pixels, `margin` the white border in modules.
await QRCode.toFile(output, content, { errorCorrectionLevel: "H", scale: 10, margin: 4 });
console.log(`QR code generated: ${output}`);
