import { db } from "../../../server/db";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await db().query("select 1 from workspaces limit 1");
    return Response.json({ status: "ready" });
  } catch {
    return Response.json({ status: "unavailable" }, { status: 503 });
  }
}
