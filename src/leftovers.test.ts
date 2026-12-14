import { test } from "node:test";
import assert from "node:assert/strict";

import { formatOrphans, orphanCommand, parseOrphans } from "./leftovers";

test("orphanCommand includes the parent pid", () => {
  const command = orphanCommand(1234);

  assert.match(command, /ParentProcessId=1234/);
  assert.match(command, /Win32_Process/);
});

test("orphanCommand throws RangeError for invalid parent pids", () => {
  assert.throws(() => orphanCommand(0), RangeError);
  assert.throws(() => orphanCommand(1.5), RangeError);
});

test("parseOrphans parses CRLF-separated listings", () => {
  const orphans = parseOrphans(
    "100\talpha.exe\t1048576\r\n200\tbeta.exe\t2097152\r\n",
  );

  assert.deepEqual(orphans, [
    { pid: 100, name: "alpha.exe", bytes: 1048576 },
    { pid: 200, name: "beta.exe", bytes: 2097152 },
  ]);
});

test("parseOrphans skips malformed lines", () => {
  const orphans = parseOrphans(
    [
      "not-a-pid\tbad.exe\t100",
      "10\tmissing-bytes-column",
      "20\talso-bad.exe\tnot-a-number",
      "30\tgood.exe\t3000",
      "",
    ].join("\n"),
  );

  assert.deepEqual(orphans, [{ pid: 30, name: "good.exe", bytes: 3000 }]);
});

test("parseOrphans treats empty bytes as zero", () => {
  const orphans = parseOrphans("300\tempty.exe\t");

  assert.deepEqual(orphans, [{ pid: 300, name: "empty.exe", bytes: 0 }]);
});

test("parseOrphans returns an empty array for empty input", () => {
  assert.deepEqual(parseOrphans(""), []);
});

test("formatOrphans returns null for no orphans", () => {
  assert.equal(formatOrphans("build", []), null);
});

test("formatOrphans formats two orphans exactly", () => {
  const message = formatOrphans("build", [
    { pid: 10, name: "alpha.exe", bytes: 1048576 },
    { pid: 20, name: "beta.exe", bytes: 2097152 },
  ]);

  assert.equal(
    message,
    "Leftover after build exited: alpha.exe (PID 10, 1.0 MB), beta.exe (PID 20, 2.0 MB). Total 3.0 MB still in use.",
  );
});
