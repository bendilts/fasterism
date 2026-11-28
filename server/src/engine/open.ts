// "Open in Siril": the image that arrives at a step shown in Siril itself, the application with its windows,
// to look at closely or to try by hand what the step is to do. Nothing comes back from there: what is found
// out is typed into the step's settings.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

const IMAGE = /\.(fits?|fts|tiff?|png|jpe?g)$/i;

/** Whether Siril opens a file of this name as an image. */
export const isImagePath = (path: string): boolean => IMAGE.test(path);

export interface Opener {
  /** Shows the image in the application. Rejects with what to tell the user when it cannot be started. */
  open(image: string): Promise<void>;
}

/** The application beside Siril's command line program. */
export class SirilOpener implements Opener {
  readonly #binary: () => Promise<string>;

  constructor(binary: () => Promise<string>) {
    this.#binary = binary;
  }

  async open(image: string): Promise<void> {
    const cli = await this.#binary();
    const bundle = /^(.*\.app)[\\/]Contents[\\/]MacOS[\\/]/i.exec(cli)?.[1];
    const [program, args] =
      process.platform === "darwin" && bundle !== undefined
        ? ["open", ["-a", bundle, image]]
        : [[join(dirname(cli), "siril"), join(dirname(cli), "siril.exe")].find((candidate) => existsSync(candidate)) ?? "siril", [image]];
    await new Promise<void>((resolve, reject) => {
      const child = spawn(program, args, { stdio: "ignore", detached: true });
      child.on("error", (error) => reject(new Error(`Siril could not be started (${program}): ${error.message}`)));
      child.on("spawn", () => {
        child.unref();
        resolve();
      });
    });
  }
}
