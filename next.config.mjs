export default {
  outputFileTracingRoot: process.cwd(),
  devIndicators: false,
  async headers() {
    return [
      {
        source: "/station.html",
        headers: [{ key: "Cache-Control", value: "no-cache" }],
      },
      {
        source: "/maps.js",
        headers: [{ key: "Cache-Control", value: "no-cache" }],
      },
    ];
  },
};
