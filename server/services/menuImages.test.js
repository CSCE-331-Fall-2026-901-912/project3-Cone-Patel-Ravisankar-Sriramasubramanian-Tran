// Unit tests for drink photo checks. No database needed.
// Run: npm test
import assert from "node:assert/strict";
import test from "node:test";
import { MAX_IMAGE_BYTES, detectImageType, validateImage, withImageVersions } from "./menuImages.js";

const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40)]);
const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP"), Buffer.alloc(40)]);

test("recognizes PNG, JPEG and WebP from their first bytes", () => {
  assert.equal(detectImageType(png), "image/png");
  assert.equal(detectImageType(jpeg), "image/jpeg");
  assert.equal(detectImageType(webp), "image/webp");
});

test("rejects files that aren't those images, whatever they're called", () => {
  assert.equal(detectImageType(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>")), null);
  assert.equal(detectImageType(Buffer.from("GIF89a" + "x".repeat(20))), null);
  assert.equal(detectImageType(Buffer.from("%PDF-1.7 hello world")), null);
  assert.equal(detectImageType(Buffer.alloc(4)), null);
  assert.equal(detectImageType("not a buffer"), null);
});

test("validateImage returns the type or a message for the manager", () => {
  assert.equal(validateImage(jpeg), "image/jpeg");
  assert.throws(() => validateImage(Buffer.alloc(0)), { status: 400, message: /Choose a photo/ });
  assert.throws(() => validateImage(Buffer.from("hello, not an image")), { status: 400, message: /PNG, JPEG or WebP/ });
  const big = Buffer.concat([jpeg, Buffer.alloc(MAX_IMAGE_BYTES)]);
  assert.throws(() => validateImage(big), { status: 413, message: /under 1 MB/ });
});

test("withImageVersions adds versions, and the menu still loads if photos can't be read", async (t) => {
  const rows = [{ menu_id: 1, item_name: "A" }, { menu_id: 2, item_name: "B" }];
  const working = { query: async () => ({ rows: [{ menu_id: 2, updated_at: "2026-11-30T12:00:00Z" }] }) };
  assert.deepEqual(
    (await withImageVersions(rows, working)).map((row) => row.image_version),
    [null, Date.parse("2026-11-30T12:00:00Z")]
  );
  t.mock.method(console, "error", () => {});
  const broken = { query: async () => { throw new Error('relation "menu_image" does not exist'); } };
  assert.deepEqual((await withImageVersions(rows, broken)).map((row) => row.image_version), [null, null]);
  assert.deepEqual((await withImageVersions(rows, broken)).map((row) => row.image_hidden), [false, false]);
});

test("withImageVersions marks drinks whose built-in photo was removed, once that table exists", async () => {
  const rows = [{ menu_id: 1, item_name: "A" }, { menu_id: 2, item_name: "B" }];
  const client = (tableExists) => ({
    query: async (sql) => {
      if (sql.includes("to_regclass")) return { rows: [{ ready: tableExists }] };
      if (sql.includes("menu_image_hidden")) return { rows: [{ menu_id: 1 }] };
      return { rows: [] }; // no uploaded photos
    },
  });
  assert.deepEqual((await withImageVersions(rows, client(true))).map((row) => row.image_hidden), [true, false]);
  assert.deepEqual((await withImageVersions(rows, client(false))).map((row) => row.image_hidden), [false, false]);
});
