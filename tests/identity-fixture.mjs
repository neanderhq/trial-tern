// Loaded only into the isolated browser-test subprocess. No app runtime switch.
import { registerHooks } from "node:module";

const adapter = process.env.TRIAL_TERN_TEST_ADAPTER_PATH;
if (adapter) {
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "./publisher.cjs" && context.parentURL === "file:///run/secrets/publisher.cjs") {
        return next(adapter, context);
      }
      return next(specifier, context);
    },
  });
}

const baseFetch = globalThis.fetch;
const project = "local-fixture";
const tenant = "local-fixture-tenant";
const signup = { email: "new-owner@alderline.example", uid: "fictional-new-owner" };
let signupPassword;
let signupCode;
const accounts = [
  { email: "avery@alderline.example", uid: "fictional-avery" },
  { email: "invited@alderline.example", uid: "fictional-invited-editor" },
  signup,
].map(account => ({
  ...account,
  token: "fixture." + Buffer.from(JSON.stringify({
    aud: project, iss: "https://securetoken.google.com/" + project, sub: account.uid,
    exp: 4102444800, firebase: { tenant },
  })).toString("base64url") + ".fixture",
}));

globalThis.fetch = async function (input, options) {
  const url = new URL(input instanceof Request ? input.url : input);
  if (url.href === process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL && process.env.TRIAL_TERN_TEST_PUBLISHER) {
    await baseFetch(new URL("/publisher-path", process.env.AWS_ENDPOINT_URL), {
      method: "POST", body: JSON.stringify({ path: "direct" }),
    });
    return new Response(null, { status: 403 });
  }
  if (url.origin !== "https://identitytoolkit.googleapis.com" || url.searchParams.get("key") !== "fictional-key") {
    return baseFetch(input, options);
  }
  const payload = JSON.parse(options.body);
  const account = accounts.find(item => item.email === payload.email || item.token === payload.idToken);
  if (payload.tenantId === tenant && account) {
    if (url.pathname.endsWith(":lookup") && payload.idToken === account.token) {
      const emailVerified = account.email !== process.env.TRIAL_TERN_TEST_UNVERIFIED_EMAIL;
      return Response.json({ users: [{ localId: account.uid, email: account.email, emailVerified }] });
    }
    if (account.uid === signup.uid && url.pathname.endsWith(":update") && payload.idToken === account.token) {
      signupPassword = payload.password;
      return Response.json({ idToken: account.token });
    }
    if (account.uid === signup.uid && url.pathname.endsWith(":signInWithPassword") && signupPassword && payload.password === signupPassword) {
      return Response.json({ idToken: account.token, localId: account.uid });
    }
    if (url.pathname.endsWith(":signInWithPassword") && account === accounts[0] && payload.password === "Fictional only 123!") {
      return Response.json({ idToken: account.token, localId: account.uid });
    }
    if (url.pathname.endsWith(":sendOobCode") && ["EMAIL_SIGNIN", "PASSWORD_RESET"].includes(payload.requestType)) {
      const callback = new URL("/", process.env.TRIAL_TERN_ORIGIN);
      if (account.uid === signup.uid) signupCode = crypto.randomUUID();
      callback.searchParams.set("oobCode", account.uid === signup.uid ? signupCode : "fictional-verification-" + account.uid);
      callback.searchParams.set("continueUrl", payload.continueUrl);
      const recorded = await baseFetch(new URL("/identity-action", process.env.AWS_ENDPOINT_URL), {
        method: "POST", body: JSON.stringify({ email: account.email, href: callback.href }),
      });
      return Response.json({ email: account.email }, { status: recorded.ok ? 200 : 500 });
    }
    if (url.pathname.endsWith(":signInWithEmailLink") && payload.oobCode &&
        payload.oobCode === (account.uid === signup.uid ? signupCode : "fictional-verification-" + account.uid)) {
      if (account.uid === signup.uid) signupCode = undefined;
      return Response.json({ idToken: account.token, localId: account.uid });
    }
  }
  return Response.json({ error: { message: "INVALID_CREDENTIAL" } }, { status: 400 });
};
