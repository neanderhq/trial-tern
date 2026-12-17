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
  if (url.href === process.env.NEANDER_AUTH_FIRST_PUBLISHER_URL && process.env.TRIAL_TERN_TEST_PUBLISHER) {
    if (options.method !== "POST" || options.redirect !== "error"
      || new Headers(options.headers).get("authorization") !== "Bearer fictional-workload-token") {
      return new Response(null, { status: 403 });
    }
    const recorded = await baseFetch(new URL("/publisher-path", process.env.AWS_ENDPOINT_URL), {
      method: "POST", body: JSON.stringify({ path: "google", endpoint: url.href }),
    });
    return Response.json({ email: accounts[0].email }, { status: recorded.ok ? 200 : 500 });
  }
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
    if (url.pathname.endsWith(":sendOobCode") && payload.requestType === "EMAIL_SIGNIN") {
      const callback = new URL("/", process.env.TRIAL_TERN_ORIGIN);
      callback.searchParams.set("oobCode", "fictional-verification-" + account.uid);
      callback.searchParams.set("continueUrl", payload.continueUrl);
      const recorded = await baseFetch(new URL("/identity-action", process.env.AWS_ENDPOINT_URL), {
        method: "POST", body: JSON.stringify({ email: account.email, href: callback.href }),
      });
      return Response.json({ email: account.email }, { status: recorded.ok ? 200 : 500 });
    }
    if (url.pathname.endsWith(":signInWithEmailLink") && payload.oobCode === "fictional-verification-" + account.uid) {
      return Response.json({ idToken: account.token, localId: account.uid });
    }
  }
  return Response.json({ error: { message: "INVALID_CREDENTIAL" } }, { status: 400 });
};
