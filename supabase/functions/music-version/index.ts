// The MUSIC page: a producer's own version of a game song (a MIDI file) is put under the song, or one is removed.
// (Arvind, 1 Dec 2026: "Man må også kunne laste opp nye MIDI-filer ... laste opp min versjon oppå Champions sin versjon".)
// Access is guarded by the shared edit key when one is set (checked in the database), not by a login, which is why
// JWT verification is off - the same as species-image.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const MAX_BYTES = 1024 * 1024;
const SONG = /^SEQ_[A-Z0-9_]{1,60}$/;

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { message: "Use POST" });
  try {
    const form = await req.formData();
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

    const { data: keyOk, error: keyError } = await supabase.rpc("check_edit_key", { p_key: String(form.get("key") ?? "") });
    if (keyError) return reply(500, { message: "Could not check the edit key" });
    if (!keyOk) return reply(403, { message: "Wrong edit key" });
    const editor = String(form.get("editor") ?? "").trim().slice(0, 40) || null;

    if (form.get("action") === "update") {
      // the game settings of a version: a sound per track and the loop (beats from the file's start)
      const id = Number(form.get("id"));
      if (!Number.isInteger(id)) return reply(400, { message: "Which version?" });
      let sounds: unknown = null;
      try { sounds = JSON.parse(String(form.get("sounds") ?? "null")); } catch (_e) { return reply(400, { message: "Unreadable sounds" }); }
      if (sounds !== null && !(Array.isArray(sounds) && sounds.length <= 64 &&
          sounds.every((x) => x === null || (typeof x === "string" && /^(auto|t\d{1,2}|p\d{3}:\d{1,3})$/.test(x))))) {
        return reply(400, { message: "Unknown sound" });
      }
      const num = (k: string) => {
        const v = String(form.get(k) ?? "").trim();
        if (v === "") return null;
        const n = Number(v);
        return Number.isFinite(n) && n >= 0 && n < 100000 ? n : NaN;
      };
      const loopStart = num("loop_start"), loopEnd = num("loop_end");
      if (Number.isNaN(loopStart) || Number.isNaN(loopEnd)) return reply(400, { message: "Unreadable loop" });
      if (loopStart !== null && loopEnd !== null && loopEnd <= loopStart) return reply(400, { message: "The loop must end after it starts" });
      const { data, error } = await supabase.from("music_versions")
        .update({ sounds, loop_start: loopStart, loop_end: loopEnd, updated_at: new Date().toISOString() })
        .eq("id", id).eq("removed", false).select("id, sounds, loop_start, loop_end").maybeSingle();
      if (error || !data) return reply(404, { message: "That version does not exist" });
      return reply(200, data);
    }

    if (form.get("action") === "remove") {
      const id = Number(form.get("id"));
      if (!Number.isInteger(id)) return reply(400, { message: "Which version?" });
      const { data, error } = await supabase.from("music_versions").update({ removed: true }).eq("id", id).select("id").maybeSingle();
      if (error || !data) return reply(404, { message: "That version does not exist" });
      return reply(200, { id, removed: true });
    }

    const song = String(form.get("song") ?? "");
    if (!SONG.test(song)) return reply(400, { message: "Unknown song" });
    const file = form.get("file");
    if (!(file instanceof File)) return reply(400, { message: "No MIDI file was sent" });
    if (file.size > MAX_BYTES) return reply(400, { message: "The MIDI file is larger than 1 MB" });
    const bytes = new Uint8Array(await file.arrayBuffer());
    // a standard MIDI file starts with "MThd"
    if (!(bytes[0] === 0x4d && bytes[1] === 0x54 && bytes[2] === 0x68 && bytes[3] === 0x64)) {
      return reply(400, { message: "That is not a MIDI file (.mid)" });
    }

    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await supabase.from("music_versions").select("id", { count: "exact", head: true }).gte("created_at", hourAgo);
    if ((count ?? 0) >= 60) return reply(429, { message: "Too many uploads in the last hour, try again later" });

    const path = `${song}/${crypto.randomUUID()}.mid`;
    const { error: uploadError } = await supabase.storage.from("music").upload(path, bytes, { contentType: "audio/midi", cacheControl: "31536000" });
    if (uploadError) return reply(500, { message: "The MIDI file could not be stored" });

    const title = String(form.get("title") ?? "").trim().slice(0, 80) || null;
    const note = String(form.get("note") ?? "").trim().slice(0, 300) || null;
    const { data: row, error: insertError } = await supabase.from("music_versions")
      .insert({ song, path, title, note, editor, bytes: bytes.length })
      .select("id, song, path, title, note, editor, created_at, sounds, loop_start, loop_end").single();
    if (insertError) {
      await supabase.storage.from("music").remove([path]);
      return reply(500, { message: "The version could not be registered" });
    }
    return reply(200, row);
  } catch (_error) {
    return reply(400, { message: "The request could not be read" });
  }
});
