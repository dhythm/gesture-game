const byId = (id) => document.getElementById(id);
const hands = {
  rock: { icon: '✊', name: 'グー', beats: 'scissors' },
  scissors: { icon: '✌️', name: 'チョキ', beats: 'paper' },
  paper: { icon: '✋', name: 'パー', beats: 'rock' },
};
const moves = Object.keys(hands);
const buttons = [...document.querySelectorAll('[data-move]')];
const video = byId('video');
const canvas = byId('overlay');
const brush = canvas.getContext('2d');
const score = { wins: 0, losses: 0, draws: 0, streak: 0, best: 0 };
let stream, model, animation, roundTimer, selected, candidate, stable;
let cameraSession = 0, frames = 0, lastFrame = -1, sampledAt = -Infinity;

function showDetected() {
  const hand = hands[selected ?? stable];
  byId('detected').textContent = hand ? `${hand.icon} ${hand.name}` : model ? '判定中…' : '待機中';
}

function classify(points) {
  if (!points) return null;
  // 正規化座標を画素に戻し、縦横比による距離の歪みを防ぐ。
  const distance = (index) => Math.hypot((points[index].x - points[0].x) * canvas.width,
    (points[index].y - points[0].y) * canvas.height);
  const extended = [distance(4) > distance(3) * 1.08,
    ...[8, 12, 16, 20].map((tip) => distance(tip) > distance(tip - 2) * 1.08)];
  const fingers = extended.slice(1); // 親指はじゃんけんの分類には使わない。
  if (fingers.every(Boolean)) return 'paper';
  if (fingers.every((open) => !open)) return 'rock';
  if (fingers[0] && fingers[1] && !fingers[2] && !fingers[3]) return 'scissors';
  return null;
}

function draw(points) {
  brush.clearRect(0, 0, canvas.width, canvas.height);
  if (!points) return;
  brush.strokeStyle = '#9df6d0';
  brush.lineWidth = Math.max(2, canvas.width / 210);
  for (const chain of [[0,1,2,3,4],[0,5,6,7,8],[5,9,10,11,12],[9,13,14,15,16],[13,17,18,19,20],[17,0]]) {
    brush.beginPath();
    chain.forEach((index, step) => {
      const point = points[index];
      brush[step ? 'lineTo' : 'moveTo'](point.x * canvas.width, point.y * canvas.height);
    });
    brush.stroke();
  }
  brush.fillStyle = '#ffdf85';
  for (const point of points) {
    brush.beginPath();
    brush.arc(point.x * canvas.width, point.y * canvas.height, brush.lineWidth * 1.5, 0, Math.PI * 2);
    brush.fill();
  }
}

function stopCamera(message = '') {
  cameraSession++;
  cancelAnimationFrame(animation);
  stream?.getTracks().forEach((track) => track.stop());
  stream = null;
  video.srcObject = null;
  model?.close();
  model = null;
  lastFrame = -1;
  frames = 0;
  stable = candidate = null;
  draw(null);
  byId('placeholder').hidden = false;
  byId('signal').textContent = '● STANDBY';
  byId('camera-label').textContent = 'カメラを起動';
  byId('camera').disabled = false;
  byId('error').textContent = message;
  showDetected();
}

function recognize(now) {
  try {
    if (now - sampledAt > 500) { stable = candidate = null; frames = 0; }
    if (video.readyState >= 2 && video.currentTime !== lastFrame) {
      lastFrame = video.currentTime;
      sampledAt = now;
      if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
      }
      const points = model.detectForVideo(video, now).landmarks[0];
      draw(points);
      const next = classify(points);
      frames = next === candidate ? frames + 1 : 1;
      candidate = next;
      stable = frames >= 3 ? next : null;
    }
    showDetected();
    animation = requestAnimationFrame(recognize);
  } catch {
    stopCamera('手の認識が停止しました。ボタンで対戦できます。');
  }
}

byId('camera').addEventListener('click', async () => {
  if (model) return stopCamera();
  const session = ++cameraSession;
  byId('camera').disabled = true;
  byId('camera-label').textContent = '起動中…';
  byId('error').textContent = '';
  try {
    const media = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
    if (session !== cameraSession) return media.getTracks().forEach((track) => track.stop());
    stream = media;
    stream.getVideoTracks()[0].addEventListener('ended', () => {
      if (session === cameraSession) stopCamera('カメラが切断されました。ボタンで対戦できます。');
    });
    video.srcObject = media;
    await video.play();
    // 遅延読み込みにより、CDNに接続できない場合もボタン対戦は独立して動く。
    const { FilesetResolver, HandLandmarker } = await import('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs');
    const files = await FilesetResolver.forVisionTasks('https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm');
    const create = (delegate) => HandLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task', delegate },
      runningMode: 'VIDEO', numHands: 1,
    });
    const detector = await create('GPU').catch(() => create('CPU'));
    if (session !== cameraSession) return detector.close();
    model = detector;
    byId('placeholder').hidden = true;
    byId('signal').textContent = '● LIVE';
    byId('camera-label').textContent = 'カメラを停止';
    byId('camera').disabled = false;
    animation = requestAnimationFrame(recognize);
  } catch (error) {
    if (session === cameraSession) stopCamera((error.name === 'NotAllowedError' ? 'カメラの使用が許可されませんでした。' : 'カメラまたは認識モデルを起動できませんでした。') + 'ボタンで対戦できます。');
  }
});

function displayHand(side, move) {
  byId(side).textContent = hands[move]?.icon ?? '?';
  byId(`${side}-name`).textContent = hands[move]?.name ?? '未選択';
}

function startRound() {
  if (roundTimer != null) return;
  displayHand('player', selected);
  displayHand('cpu', null);
  byId('start').disabled = true;
  byId('result').textContent = '3';
  let count = 3;
  let resultText;
  roundTimer = setInterval(() => {
    count--;
    if (count > 0) { byId('result').textContent = count; return; }
    if (count === 0) {
      // ポンの瞬間に一度だけ確定。ボタン入力は常にカメラより優先する。
      const move = selected ?? (performance.now() - sampledAt < 500 ? stable : null);
      buttons.forEach((button) => { button.disabled = true; });
      byId('result').textContent = 'ポン！';
      displayHand('player', move);
      if (move) {
        const cpu = moves[Math.floor(Math.random() * moves.length)];
        displayHand('cpu', cpu);
        const outcome = cpu === move ? 'draws' : hands[move].beats === cpu ? 'wins' : 'losses';
        score[outcome]++;
        score.streak = outcome === 'wins' ? score.streak + 1 : 0;
        score.best = Math.max(score.best, score.streak);
        for (const [id, value] of Object.entries(score)) byId(id).textContent = value;
        resultText = { wins: 'あなたの勝ち！', losses: 'あなたの負け', draws: 'あいこ' }[outcome];
      } else {
        resultText = model ? '手が見えませんでした。もう一度！' : 'グー・チョキ・パーを選んでね！';
      }
      return;
    }
    clearInterval(roundTimer);
    roundTimer = null;
    selected = null;
    buttons.forEach((button) => { button.disabled = false; button.setAttribute('aria-pressed', 'false'); });
    byId('result').textContent = resultText;
    byId('start-label').textContent = 'もう一度';
    byId('start').disabled = false;
    showDetected();
  }, 600);
}

byId('start').addEventListener('click', startRound);
buttons.forEach((button) => button.addEventListener('click', () => {
  selected = button.dataset.move;
  buttons.forEach((item) => item.setAttribute('aria-pressed', String(item === button)));
  displayHand('player', selected);
  showDetected();
  startRound();
}));
window.addEventListener('pagehide', () => stopCamera());
