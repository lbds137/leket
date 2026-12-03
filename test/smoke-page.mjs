// The smoke suite's synthetic Messenger collector page builders, in their own module: the
// page-builder canary (test/smoke-page-builder.test.js) must not import smoke.mjs — its
// import runs the whole suite's side effects (it boots the extension). Importing this
// module is side-effect-free; the canary builds both stall variants from it directly.
// dir="rtl" as Messenger serves it to an RTL locale (Hebrew): the panel must still read left to right.
// stall=true appends a 13th row whose img is a parked fbcdn.net fetch (Close-mid-flight act, #300 low)
export const MESSENGER_HANG_URL = "https://scontent.smoke.fbcdn.net/v/t1/hang.jpg?oh=smoke";
export const messengerCollectorPage = (stall) => `<!doctype html><html dir="rtl"><head><title>(2) Ada Example | Messenger</title>
<meta name="leket-poll-ms" content="40"></head><body>`
  + `<div role="main"><div id="scroller" style="height:200px;overflow-y:auto"></div></div>`
  + `<script>(() => {
    const stall = ${stall};
    const scroller = document.getElementById("scroller");
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 160;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#336699";
    ctx.fillRect(0, 0, 160, 160);
    const jpegUrl = canvas.toDataURL("image/jpeg");

    const mp4Bytes = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32, 1, 2, 3, 4]);
    const videoUrl = URL.createObjectURL(new Blob([mp4Bytes], { type: "video/mp4" }));

    const hdr = document.createElement("img");
    hdr.width = 60;
    hdr.height = 60;
    hdr.style.cssText = "width:60px;height:60px;display:block";
    scroller.appendChild(hdr);

    const baseMs = Date.UTC(2026, 10, 15, 10, 0, 0);
    const msPair = (ms) => [Math.floor(ms / 2 ** 32), ms | 0];
    const makeFiber = (message, outgoing, name) => {
      const nodes = [];
      for (let d = 0; d <= 60; d++) {
        let memoizedProps = {};
        if (d === 10) memoizedProps = { message: { messageId: "decoy-low", timestampMs: [0, 1000], senderId: [0, 999], text: "decoy", displayedContentTypes: [0, 1] } };
        else if (d === 24) memoizedProps = { message };
        else if (d === 30) memoizedProps = { message: { messageId: "decoy-high", timestampMs: [0, 2000], senderId: [0, 998], text: "decoy", displayedContentTypes: [0, 1] } };
        else if (d === 40) memoizedProps = { outgoing };
        else if (d === 56) memoizedProps = { value: { contact: { name } } };
        nodes.push({ memoizedProps, return: null });
      }
      for (let d = 0; d < nodes.length - 1; d++) nodes[d].return = nodes[d + 1];
      return nodes[0];
    };

    for (let i = 1; i <= (stall ? 13 : 12); i++) {
      const id = "mc-" + String(i).padStart(2, "0");
      const isAda = i % 2 === 1;
      const isMedia = i === 3 || i === 6 || (stall && i === 13);
      const row = document.createElement("div");
      row.dataset.messageId = id;
      row.dataset.scope = "messages_table";
      row.style.height = "40px";
      row.__reactFiber$x = makeFiber({
        messageId: id,
        timestampMs: msPair(baseMs + i * 60000),
        senderId: [0, isAda ? 101 : 102],
        text: "synthetic row " + i,
        isUnsent: false,
        editCount: 0,
        displayedContentTypes: [0, isMedia ? 3 : 1],
      }, isAda, isAda ? "Ada Example" : "Bo Example");
      if (i === 3) {
        const img = document.createElement("img");
        img.width = 160;
        img.height = 160;
        img.src = jpegUrl;
        row.appendChild(img);
      } else if (i === 6) {
        const v = document.createElement("video");
        v.src = videoUrl;
        row.appendChild(v);
      } else if (stall && i === 13) {
        const img = document.createElement("img");
        img.width = 300;
        img.height = 300;
        img.src = ${JSON.stringify(MESSENGER_HANG_URL)};
        row.appendChild(img);
      }
      scroller.appendChild(row);
    }
    ${stall ? `window.addEventListener("error", (e) => { if (typeof e.message === "string" && e.message) (window.__leketErrors = window.__leketErrors || []).push(e.message); }, true);
    window.addEventListener("unhandledrejection", (e) => { const m = e && e.reason && e.reason.message; if (typeof m === "string" && m) (window.__leketErrors = window.__leketErrors || []).push(m); }, true);` : ""}
  })()</script></body></html>`;
