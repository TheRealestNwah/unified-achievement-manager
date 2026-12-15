import fs from "fs";
import path from "path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const { root } = vi.hoisted(() => ({ root: `${process.env.TEMP ?? process.env.TMPDIR ?? "/tmp"}/uam-uploads-${process.pid}` }));
vi.mock("../config", () => ({ config: { uploadsDir: `${root}/data/uploads` } }));

import { deleteIfUploaded, deleteUploadedFiles, isAllowedImageType, saveImageBuffer } from "./uploads";

const outside = path.join(root, "data", "secrets.json");

beforeEach(() => {
    fs.mkdirSync(path.dirname(outside), { recursive: true });
    fs.writeFileSync(outside, "keep me");
});

afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe("deleting uploaded files", () => {
    it("deletes a file the app saved, once", async () => {
        const url = await saveImageBuffer("covers", Buffer.from("x"), "image/png");
        const file = path.join(root, "data", url);
        expect(fs.existsSync(file)).toBe(true);

        await deleteUploadedFiles([url, url]);

        expect(fs.existsSync(file)).toBe(false);
    });

    it("never reaches outside the uploads folder", async () => {
        await deleteUploadedFiles(["/uploads/../secrets.json", "/uploads/covers/../../secrets.json", "/uploads/..\\..\\secrets.json"]);
        deleteIfUploaded("/uploads/../secrets.json");
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(fs.readFileSync(outside, "utf8")).toBe("keep me");
    });

    it("ignores pasted web addresses and empty values", async () => {
        await expect(deleteUploadedFiles(["https://example.com/uploads/a.png", null, undefined, ""])).resolves.toBeUndefined();
    });
});

describe("isAllowedImageType", () => {
    it("allows only the four image types", () => {
        expect(["image/jpeg", "image/png", "image/webp", "image/gif"].every(isAllowedImageType)).toBe(true);
        for (const type of ["image/svg+xml", "text/html", "toString", "__proto__", ""]) expect(isAllowedImageType(type)).toBe(false);
    });
});
