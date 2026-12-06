/*
 * arjs-fix.js — 修正 AR.js（marker 模式）在手機直向時模型偏斜、對不準的問題
 * 放在 aframe-ar.js 之後、<a-scene> 之前載入。
 *
 * 原本 AR.js 的問題：
 *  1. 偵測用畫布固定 640x480（橫向 4:3），直向影片被縮成 360x480 塞在中間；
 *     影片若不是剛好 3:4（例如三星常給 9:16），影像會被拉伸 → 姿態算錯、模型歪斜。
 *  2. 3D 畫布在直向時被強制設成 4:3，與實際顯示的影片大小、位置不同 → 模型偏移。
 *  3. 相機參數 camera_para.dat 是 640x480 的舊網路攝影機（約 55°），
 *     直向使用時等於假設視角只有約 43°，手機實際約 60~70° → 模型傾斜。
 *
 * 這個修正：
 *  - 依實際影片長寬比建立偵測畫布（長邊 640），不拉伸、不留黑邊。
 *  - 依實際影片尺寸即時產生相機參數（方形像素、主點置中），視角可用網址 ?fov=65 調整。
 *  - 3D 畫布與影片完全重疊（同大小、同位置）。
 *  - 手機轉向（直↔橫）時自動重新載入。
 */
(function () {
  'use strict';

  var params = new URLSearchParams(location.search);
  // 相機長邊的水平視角（度）。一般手機主鏡頭約 60~70 度。
  var FOV_LONG = parseFloat(params.get('fov')) || 65;
  var PROC_LONG = 640; // 偵測畫布的長邊像素

  // 產生 ARToolKit 相機參數檔（ARParam version 4，176 bytes，big-endian）
  function makeCameraParam(w, h, fovLongDeg) {
    var f = (Math.max(w, h) / 2) / Math.tan(fovLongDeg * Math.PI / 360);
    var cx = w / 2, cy = h / 2;
    var buf = new ArrayBuffer(176), dv = new DataView(buf), o = 0;
    dv.setInt32(o, w); o += 4;
    dv.setInt32(o, h); o += 4;
    var mat = [f, 0, cx, 0, 0, f, cy, 0, 0, 0, 1, 0];
    for (var i = 0; i < 12; i++) { dv.setFloat64(o, mat[i]); o += 8; }
    // dist_factor v4: k1, k2, p1, p2, fx, fy, x0, y0, s（不做鏡頭畸變校正）
    var dist = [0, 0, 0, 0, f, f, cx, cy, 1];
    for (var j = 0; j < 9; j++) { dv.setFloat64(o, dist[j]); o += 8; }
    return new Uint8Array(buf);
  }

  function getSession() {
    var scene = document.querySelector('a-scene');
    var sys = scene && scene.systems && scene.systems.arjs;
    return sys && sys._arSession;
  }

  // 讓 3D 畫布（document.body）與影片元素完全同大小、同位置
  function patchSourceSizing(arSource) {
    var proto = Object.getPrototypeOf(arSource);
    if (proto.__arjsFixPatched) return;
    proto.__arjsFixPatched = true;
    proto.copyElementSizeTo = function (el) {
      el.style.width = this.domElement.style.width;
      el.style.height = this.domElement.style.height;
      el.style.marginLeft = this.domElement.style.marginLeft;
      el.style.marginTop = this.domElement.style.marginTop;
    };
  }

  var ready = false;
  var initAspect = 0;

  // 必須比 AR.js 自己的監聽器先註冊（本檔在 <a-scene> 之前載入即可）
  window.addEventListener('arjs-video-loaded', function (ev) {
    if (ready) return; // 第二次（由本程式重新發出）放行給 AR.js
    var session = getSession();
    var video = ev.detail && ev.detail.component;
    if (!session || !video) return; // 不是預期的情況，就不介入
    ev.stopImmediatePropagation();   // 先攔下，等影片尺寸確定再交給 AR.js

    patchSourceSizing(session.arSource);

    function go() {
      var vw = video.videoWidth, vh = video.videoHeight;
      if (!vw || !vh) { setTimeout(go, 50); return; }
      var s = PROC_LONG / Math.max(vw, vh);
      var pw = Math.round(vw * s / 2) * 2, ph = Math.round(vh * s / 2) * 2;
      var p = session.arContext.parameters;
      p.canvasWidth = pw;
      p.canvasHeight = ph;
      p.cameraParametersUrl = makeCameraParam(pw, ph, FOV_LONG);
      initAspect = vw / vh;
      console.log('[arjs-fix] video ' + vw + 'x' + vh + ' → 偵測畫布 ' + pw + 'x' + ph + '，視角 ' + FOV_LONG + '°');

      // 偵測畫布已與影片同比例，不需要 AR.js 的直向黑邊處理
      session.arContext.addEventListener('initialized', function () {
        var c = session.arContext.arController;
        Object.defineProperty(c, 'orientation', { get: function () { return 'landscape'; }, set: function () {}, configurable: true });
        c.options.orientation = 'landscape';
        session.arSource.onResize(session.arContext, session.parameters.renderer, session.parameters.camera);
        window.dispatchEvent(new Event('resize'));
      });

      ready = true;
      window.dispatchEvent(new CustomEvent('arjs-video-loaded', { detail: { component: video } }));
    }
    go();
  });

  // 手機轉向後影片方向改變 → 重新載入（偵測畫布尺寸需要重建）
  setInterval(function () {
    if (!ready || !initAspect) return;
    var v = document.getElementById('arjs-video');
    if (!v || !v.videoWidth) return;
    var a = v.videoWidth / v.videoHeight;
    if ((a > 1) !== (initAspect > 1)) location.reload();
  }, 1000);
})();
