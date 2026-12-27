(function () {
  const m = location.pathname.match(/^\/capture\/([^/]+)/);
  const id = m ? decodeURIComponent(m[1]) : null;
  const $ = (s) => document.querySelector(s);
  const video = $('#video'), viewer = $('#viewer'), flash = $('#flash');
  let stream = null, facing = 'environment', sent = 0, busy = false;

  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(t._t); t._t = setTimeout(() => t.classList.remove('show'), 2200);
  }

  async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    try {
      if (stream) stream.getTracks().forEach(t => t.stop());
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1440 } },
        audio: false
      });
      video.srcObject = stream;
      await video.play().catch(() => {});
      viewer.classList.add('live');
    } catch (e) {
      viewer.classList.remove('live');
      $('#placeholder').innerHTML = '<div>Camera unavailable.<br>Use “Choose photo” to take or pick a picture.</div>';
    }
  }

  function compress(source, w, h) {
    const maxSide = 2200;
    let tw = w, th = h;
    if (Math.max(w, h) > maxSide) {
      const k = maxSide / Math.max(w, h);
      tw = Math.round(w * k); th = Math.round(h * k);
    }
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, tw, th);
    ctx.drawImage(source, 0, 0, tw, th);
    return c.toDataURL('image/jpeg', 0.86);
  }

  async function upload(dataUrl) {
    if (!id) { toast('Missing capture session'); return; }
    if (busy) return;
    busy = true;
    try {
      const res = await fetch(`/api/captures/${encodeURIComponent(id)}/images`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageBase64: dataUrl })
      });
      if (!res.ok) throw new Error('upload failed');
      sent++;
      $('#count').textContent = sent + (sent === 1 ? ' page sent' : ' pages sent');
      const img = document.createElement('img');
      img.src = dataUrl;
      $('#thumbs').prepend(img);
      toast('Page ' + sent + ' sent to computer');
    } catch (e) {
      toast('Upload failed — check the connection');
    } finally {
      busy = false;
    }
  }

  $('#shutterBtn').addEventListener('click', () => {
    if (!viewer.classList.contains('live') || !video.videoWidth) {
      $('#fileInput').click();
      return;
    }
    flash.classList.add('on');
    requestAnimationFrame(() => requestAnimationFrame(() => flash.classList.remove('on')));
    const dataUrl = compress(video, video.videoWidth, video.videoHeight);
    upload(dataUrl);
  });

  $('#pickBtn').addEventListener('click', () => $('#fileInput').click());
  $('#switchBtn').addEventListener('click', () => {
    facing = facing === 'environment' ? 'user' : 'environment';
    startCamera();
  });

  $('#fileInput').addEventListener('change', async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    try {
      const bmp = await createImageBitmap(file);
      await upload(compress(bmp, bmp.width, bmp.height));
    } catch (err) {
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => { upload(compress(img, img.naturalWidth, img.naturalHeight)); URL.revokeObjectURL(url); };
      img.onerror = () => toast('Could not read that image');
      img.src = url;
    }
  });

  $('#doneBtn').addEventListener('click', () => {
    if (stream) stream.getTracks().forEach(t => t.stop());
    document.body.innerHTML = '<div style="padding:60px 24px;text-align:center;font-family:system-ui,sans-serif;color:#f1f5f9;background:#0f172a;min-height:100vh"><div style="font-size:44px">✓</div><h2 style="margin:12px 0 6px">All done</h2><p style="color:#94a3b8;font-size:14px">' + sent + ' page' + (sent === 1 ? '' : 's') + ' sent. You can close this tab and return to your computer.</p></div>';
  });

  startCamera();
})();
