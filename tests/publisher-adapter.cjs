// Stand-in for the read-only helpers mounted by Publish and Preview.
async function record(path, args) {
  if (args.length !== 0) throw new Error("Expected the zero-argument platform adapter");
  const recorded = await fetch(new URL("/publisher-path", process.env.AWS_ENDPOINT_URL), {
    method: "POST", body: JSON.stringify({ path }),
  });
  if (!recorded.ok) throw new Error("Publisher fixture could not record the adapter call");
}

exports.requestFirstPublisher = async (...args) => {
  await record("app-pass", args);
  switch (process.env.TRIAL_TERN_TEST_PUBLISHER) {
    case "adapter-error": throw new Error("Fictional adapter error");
    case "unverified": return new Response(null, { status: 409 });
    case "invalid-response": return Response.json({ email: null });
    default: return Response.json({ email: "AVERY@alderline.example" });
  }
};

exports.requestPreviewOwner = async (...args) => {
  await record("preview", args);
  switch (process.env.TRIAL_TERN_TEST_PUBLISHER) {
    case "adapter-error": throw new Error("Fictional helper error");
    case "unverified": return null;
    case "invalid-response": return "not-an-email";
    default: return "AVERY@alderline.example";
  }
};
