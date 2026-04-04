(function(){
  let video, canvas, photo, startbutton, endbutton;
  let stream = null;

  function startup(){
    video = document.getElementById('video');
    canvas = document.getElementById('canvas');
    photo = document.getElementById('photo');
    startbutton = document.getElementById('startbutton');
    endbutton = document.getElementById('endbutton');

    // request camera with higher-resolution hints to improve capture quality
    const constraints = {
      video: {
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30 }
      },
      audio: false
    };
    navigator.mediaDevices.getUserMedia(constraints)
      .then(s=>{
        stream = s;
        video.srcObject = s;
        return video.play();
      })
      .catch(err=>{console.warn('getUserMedia error',err)});

    // draw loop: draw video into canvas with cover behaviour
    function drawLoop(){
      if(video.readyState >= 2){
        drawCover(video, canvas);
      }
      requestAnimationFrame(drawLoop);
    }
    requestAnimationFrame(drawLoop);

    // capture button
    startbutton && startbutton.addEventListener('click', ev=>{ ev.preventDefault(); takePicture(); });
    endbutton && endbutton.addEventListener('click', ev=>{ ev.preventDefault(); stopRecording(); });
  }

  // draw video onto canvas using CSS-like cover (preserve aspect, fill canvas, crop center)
  function drawCover(videoEl, canvasEl){
    const vw = videoEl.videoWidth || videoEl.clientWidth;
    const vh = videoEl.videoHeight || videoEl.clientHeight;
    const cw = canvasEl.clientWidth || window.innerWidth;
    const ch = canvasEl.clientHeight || window.innerHeight;

    // handle HiDPI
    const DPR = window.devicePixelRatio || 1;
    const bw = Math.max(1, Math.floor(cw * DPR));
    const bh = Math.max(1, Math.floor(ch * DPR));
    if(canvasEl.width !== bw || canvasEl.height !== bh){
      canvasEl.width = bw;
      canvasEl.height = bh;
    }

    // compute cover source rect
    const videoRatio = vw / vh;
    const canvasRatio = cw / ch;
    let sx, sy, sw, sh;
    if(videoRatio > canvasRatio){
      // video wider than canvas -> crop left/right
      sh = vh;
      sw = vh * canvasRatio;
      sx = (vw - sw) / 2;
      sy = 0;
    } else {
      // video taller than canvas -> crop top/bottom
      sw = vw;
      sh = vw / canvasRatio;
      sx = 0;
      sy = (vh - sh) / 2;
    }

    const ctx = canvasEl.getContext('2d');
    // clear
    ctx.clearRect(0,0,canvasEl.width,canvasEl.height);

    // draw with source rect scaled to destination (use DPR scaling)
    ctx.drawImage(videoEl, sx, sy, sw, sh, 0, 0, canvasEl.width, canvasEl.height);
  }

  function takePicture(){
    if(!video || !photo) return;
    // capture at the camera's native resolution for best quality
    const vW = video.videoWidth || video.clientWidth;
    const vH = video.videoHeight || video.clientHeight;
    if(!vW || !vH){
      console.warn('Video dimensions not ready for capture');
      // fallback to shown canvas
      const data = canvas.toDataURL('image/png');
        photo.src = data;
        photo.style.display = 'block';
        return;
    }

    // limit to a reasonable max to avoid huge images
    const MAX_W = 3840; // 4k cap
    const MAX_H = 2160;
    const outW = Math.min(vW, MAX_W);
    const outH = Math.min(vH, MAX_H);
    const DPR = window.devicePixelRatio || 1;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = Math.floor(outW * DPR);
    outCanvas.height = Math.floor(outH * DPR);
    const ctx = outCanvas.getContext('2d');

    // Draw full native frame scaled to output canvas (no upscaling beyond native)
    ctx.drawImage(video, 0, 0, vW, vH, 0, 0, outCanvas.width, outCanvas.height);

    const data = outCanvas.toDataURL('image/png');
    photo.src = data;
  }

  function stopRecording(){
    if(stream){
      stream.getTracks().forEach(t=>t.stop());
      stream = null;
    }
  }

  // respond to resize so canvas client sizes stay correct
  window.addEventListener('resize', ()=>{
    // force canvas size recalculation on next frame
    if(canvas){
      canvas.width = canvas.width; // no-op triggers size check in drawCover
    }
  });

  window.addEventListener('load', startup, false);



  
})();