// Loaded only into the isolated browser-test subprocess. No app runtime switch.
const baseFetch = globalThis.fetch;
const project = "local-fixture";
const tenant = "local-fixture-tenant";
const accounts = [
  { email: "avery@alderline.example", uid: "fictional-avery" },
  { email: "invited@alderline.example", uid: "fictional-invited-editor" },
].map(account => ({
  ...account,
  token: "fixture." + Buffer.from(JSON.stringify({
    aud: project, iss: "https://securetoken.google.com/" + project, sub: account.uid,
    exp: 4102444800, firebase: { tenant },
  })).toString("base64url") + ".fixture",
}));

globalThis.fetch = async function (input, options) {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.origin !== "https://identitytoolkit.googleapis.com" || url.searchParams.get("key") !== "fictional-key") {
    return baseFetch(input, options);
  }
  const payload = JSON.parse(options.body);
  const account = accounts.find(item => item.email === payload.email || item.token === payload.idToken);
  if (payload.tenantId === tenant && account) {
    if (url.pathname.endsWith(":lookup") && payload.idToken === account.token) {
      return Response.json({ users: [{ localId: account.uid, email: account.email, emailVerified: true }] });
    }
    if (url.pathname.endsWith(":signInWithPassword") && account === accounts[0] && payload.password === "Fictional only 123!") {
      return Response.json({ idToken: account.token, localId: account.uid });
    }
    if (url.pathname.endsWith(":sendOobCode") && payload.requestType === "EMAIL_SIGNIN" && account === accounts[1]) {
      return Response.json({ email: account.email });
    }
    if (url.pathname.endsWith(":signInWithEmailLink") && account === accounts[1] && payload.oobCode === "fictional-invite-verification") {
      return Response.json({ idToken: account.token, localId: account.uid });
    }
  }
  return Response.json({ error: { message: "INVALID_CREDENTIAL" } }, { status: 400 });
};
