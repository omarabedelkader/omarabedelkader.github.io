import QRCode from "qrcode";

// Address of the website.
const content = "https://www.omarabedelkader.com";
const output = "qrcode_website.png";

// `scale` is the size of a module in pixels, `margin` the white border in modules.
await QRCode.toFile(output, content, { errorCorrectionLevel: "H", scale: 10, margin: 4 });
console.log(`QR code generated: ${output}`);
