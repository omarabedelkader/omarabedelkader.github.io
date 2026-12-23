// Runs the `pandoc` command. It must be installed (https://pandoc.org).
import { execFile } from "node:child_process";

/** Convert Markdown text. Returns the result, or writes it to `output` when given. */
export function pandoc(markdown, to, extraArgs = [], { output } = {}) {
  const args = ["--from=markdown", `--to=${to}`, ...(output ? [`--output=${output}`] : []), ...extraArgs];
  return new Promise((resolve, reject) => {
    const child = execFile("pandoc", args, { maxBuffer: 256 * 1024 * 1024 }, (error, stdout, stderr) => {
      if (error?.code === "ENOENT") {
        reject(new Error("pandoc is not installed: see https://pandoc.org/installing.html"));
      } else if (error) {
        reject(new Error(`pandoc failed (${error.code ?? error.signal}): ${stderr}`));
      } else {
        if (stderr) process.stderr.write(stderr);
        resolve(stdout);
      }
    });
    // An early pandoc failure closes the pipe; the callback above reports it.
    child.stdin.on("error", () => {});
    child.stdin.end(markdown);
  });
}
