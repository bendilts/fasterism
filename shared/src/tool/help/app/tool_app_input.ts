import type { ToolAbout, ToolHelp } from "../help.ts";

export const ABOUT: ToolAbout = {
  text: [
    "A port of the composite, seen from inside it: what arrives on the composite's input comes out of this step, to as many steps as it is connected to.",
    "It belongs only inside a composite, and does nothing itself. Whether the port takes one file or a set, and whether it is optional, follows from what the step is connected to.",
  ],
};

export const HELP: ToolHelp = {
  label: {
    title: "Port name",
    text: [
      'The name of the input port this step makes on the composite step, as seen from outside. Empty, it takes the name of the first port it feeds inside (or "Input").',
      "Whether the port takes one file or a set, and whether it is optional, follows from what the step is connected to inside.",
    ],
  },
  progressive: {
    title: "Shown once the port above is in use",
    text: [
      "For a composite with room for more of something than is usually needed (the channels of a common crop). On, the composite step does not show this port until a line ends on it or on the input port above it: it shows the ports in use and one more.",
      "An output of the composite that can give nothing while this port is not there (its steps inside need what arrives here) is not shown either, until then.",
      "Only what the composite step shows: the port is there all the same, and a line already on it stays.",
    ],
  },
};
