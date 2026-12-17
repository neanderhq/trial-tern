// Stand-in for the read-only adapter mounted by the published runtime.
exports.requestFirstPublisher = async (...args) => {
  if (args.length !== 0) throw new Error("Expected the zero-argument platform adapter");
  const recorded = await fetch(new URL("/publisher-path", process.env.AWS_ENDPOINT_URL), {
    method: "POST", body: JSON.stringify({ path: "app-pass" }),
  });
  if (!recorded.ok) throw new Error("Publisher fixture could not record the adapter call");
  switch (process.env.TRIAL_TERN_TEST_PUBLISHER) {
    case "adapter-error": throw new Error("Fictional adapter error");
    case "unverified": return new Response(null, { status: 409 });
    case "invalid-response": return Response.json({ email: null });
    default: return Response.json({ email: "AVERY@alderline.example" });
  }
};
