import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { backupDataFolder, importFromArchive, restoreDataFolder } from "./backup";

let root: string;
let dataDir: string;

function write(file: string, text: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
}

function seed(dir: string, label: string): void {
    write(path.join(dir, "secrets.json"), `secrets ${label}`);
    write(path.join(dir, "database.json"), `database ${label}`);
    write(path.join(dir, "postgres", "PG_VERSION"), "17");
    write(path.join(dir, "uploads", "covers", "a.png"), `cover ${label}`);
}

const read = (...parts: string[]) => fs.readFileSync(path.join(dataDir, ...parts), "utf8");
const leftovers = () => fs.readdirSync(dataDir).filter((name) => /^(restoring|before restore|importing)/.test(name));

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "uam-backup-"));
    dataDir = path.join(root, "data");
    seed(dataDir, "old");
});

afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
});

describe("restoreDataFolder", () => {
    it("puts the backup in place and keeps what it replaced", async () => {
        const archive = path.join(root, "backup.tar.gz");
        await backupDataFolder(dataDir, archive);
        seed(dataDir, "new");

        const previous = await restoreDataFolder(dataDir, archive);

        expect(read("secrets.json")).toBe("secrets old");
        expect(read("uploads", "covers", "a.png")).toBe("cover old");
        expect(fs.readFileSync(path.join(previous, "secrets.json"), "utf8")).toBe("secrets new");
        expect(leftovers()).toEqual([path.basename(previous)]);
    });

    it("refuses an archive that isn't a backup and leaves the data alone", async () => {
        const stranger = path.join(root, "stranger");
        write(path.join(stranger, "app.json"), "{}");
        const archive = path.join(root, "stranger.tar.gz");
        await backupDataFolder(stranger, archive);

        await expect(restoreDataFolder(dataDir, archive)).rejects.toThrow(/isn't a Unified Achievement Manager backup/);

        expect(read("secrets.json")).toBe("secrets old");
        expect(leftovers()).toEqual([]);
    });

    it("puts everything back when moving the backup into place fails partway", async () => {
        const archive = path.join(root, "backup.tar.gz");
        await backupDataFolder(dataDir, archive);
        seed(dataDir, "new");

        const rename = fs.renameSync.bind(fs);
        vi.spyOn(fs, "renameSync").mockImplementation((from, to) => {
            if (String(from).includes("restoring") && String(from).endsWith("uploads")) throw new Error("disk full");
            return rename(from, to);
        });

        await expect(restoreDataFolder(dataDir, archive)).rejects.toThrow("disk full");

        expect(read("secrets.json")).toBe("secrets new");
        expect(read("postgres", "PG_VERSION")).toBe("17");
        expect(read("uploads", "covers", "a.png")).toBe("cover new");
        expect(leftovers()).toEqual([]);
    });
});

describe("importFromArchive", () => {
    it("tells a backup from an export without touching the data", async () => {
        const archive = path.join(root, "backup.tar.gz");
        await backupDataFolder(dataDir, archive);
        const portable = { exportPortableData: vi.fn(), importPortableData: vi.fn() };

        await expect(importFromArchive(portable, dataDir, archive)).rejects.toThrow(/is a backup, not an export/);

        expect(portable.importPortableData).not.toHaveBeenCalled();
        expect(leftovers()).toEqual([]);
    });
});
