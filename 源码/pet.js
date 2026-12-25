let customAssetBaseUrl = "";
let petConfig = PetSettings.defaults();
const enabled = id => petConfig.features[id]?.enabled !== false;
const animations = {
  default: "assets/sleep.gif",
  hover: "assets/jump.gif",
  click: "assets/heart.gif",
  drag: "assets/special.gif",
  taskComplete: "assets/usageOver3Hours.gif",
  scroll: "assets/scroll.gif",
  mealtime: "assets/mealtime.gif",
  startup: "assets/turn on.gif",
  send: "assets/send.gif",
  good: "assets/good.gif",
  delete: "assets/delete.gif",
  typing: "assets/pause.gif",
  undo: "assets/undo.gif",
  love520: "assets/520.gif",
  love521: "assets/521.gif",
  morningReading: "assets/morning-reading.gif",
  morningDrink: "assets/morning-drink.gif",
  afterWork: "assets/after-work.gif",
  music: "assets/music.gif",
  sleep: "assets/sleepy.gif",
  sleep2: "assets/sleepy2.gif",
};

const priority = {
  default: 0,
  music: 1,
  mealtime: 1,
  hover: 1,
  scroll: 2,
  click: 3,
  send: 3,
  good: 3,
  delete: 3,
  typing: 3,
  undo: 3,
  drag: 4,
  taskComplete: 5,
  startup: 6,
  love520: 6,
  love521: 6,
  morningReading: 1,
  morningDrink: 1,
  afterWork: 1,
  sleep: 1,
  sleep2: 1,
};

let TASK_COMPLETE_GIF_DURATION_MS = 2060;
const TASK_COMPLETE_PLAY_COUNT = 2;
let HEART_GIF_DURATION_MS = 1440;
// turn on.gif: 18 frames, including the first and last frame pauses.
let STARTUP_GIF_DURATION_MS = 2900;
// scroll.gif: 18 frames, 80 ms per frame.
let SCROLL_GIF_DURATION_MS = 1440;
const SCROLL_IDLE_MS = 160;
const KEYBOARD_GIF_DURATION_MS = { send: 1740, good: 1000, delete: 1840, undo: 2000, typing: 500 };
// Keep the original gap between keystrokes, plus two seconds after the last release.
const TYPING_GAP_MS = 320 + 2000;
const GOOD_PLAY_COUNT = 2;
const MUSIC_ANIMATIONS = [
  // Both groups last 9.6 seconds: 1.6s × 6 and 1.92s × 5.
  { src: "assets/music.gif", durationMs: 1600, playCount: 6 },
  { src: "assets/music-dance.gif", durationMs: 1920, playCount: 5 },
];
const SCHEDULED_ANIMATIONS = [
  { time: "05:20", effect: "love520" }, // 05:20:00–05:20:59
  { time: "17:20", effect: "love520" }, // 17:20:00–17:20:59
  { time: "05:21", effect: "love521" }, // 05:21:00–05:21:59
  { time: "17:21", effect: "love521" }, // 17:21:00–17:21:59
];
const timedEffects = ["morningReading", "morningDrink", "afterWork"];
let customTimers = [];
const NIGHTTIME_WINDOWS = [
  { start: 23 * 60, end: 24 * 60, effect: "sleep", interruptible: true },
  { start: 0, end: 2 * 60, effect: "sleep2", interruptible: true },
];
const BASE_PET_WIDTH = 180;
const BASE_HIT_AREA_WIDTH = 170;
const BASE_HIT_AREA_HEIGHT = 150;
const WINDOW_PADDING_X = 36;
const WINDOW_PADDING_Y = 56;
const MIN_SCALE = 0.6;
const MAX_SCALE = 2;
const DRAG_THRESHOLD_PX = 4;
let currentState = "default";
let isPressing = false;
let isDragging = false;
let isHovering = false;
let suppressNextClick = false;
let dragOffset = { x: 0, y: 0 };
let dragStart = { x: 0, y: 0 };
let scale = 1;
let taskCompleteTimer = 0;
let clickTimer = 0;
let lastWindowSize = { width: 0, height: 0 };
let suppressHoverUntilLeave = false;
let isScaling = false;
let ignoreMouseEvents = true;
let scrollTimer = 0;
let scrollLoadListener = null;
let lastScrollTime = 0;
let scrollPlaybackId = 0;
let startupPlaying = false;
let startupPlayed = false;
let cancelStartup = null;
let taskCompleteAfterStartup = false;
const keyboardPressed = Object.fromEntries(Object.keys(KEYBOARD_GIF_DURATION_MS).map(effect => [effect, false]));
let lastTypingRelease = -Infinity;
let keyboardTimer = 0;
let keyboardLoadListener = null;
let keyboardErrorListener = null;
let keyboardPlaybackId = 0;
let scheduledPlaying = false;
let scheduledEffect = "";
let scheduledInterruptible = false;
let scheduledPlaybackId = 0;
let scheduledErrorListener = null;
let failedScheduledSlot = "";
let taskCompleteAfterScheduled = false;
let timedInteractionPlaying = false;
let timedInteractionEffect = "";
let musicPlaybackState = "idle";
let musicCycleTimer = 0;
let musicLoadListener = null;
let musicErrorListener = null;
let musicPlaybackId = 0;
let musicAnimationIndex = 0;
let musicCyclesPlayed = 0;

const pet = document.querySelector("#pet");
const petShell = document.querySelector("#pet-shell");
const hitArea = document.querySelector("#pet-hit-area");
const controls = document.querySelector("#controls");
const scaleHandle = document.querySelector("#scale-handle");
const closeTip = document.querySelector("#close-tip");
function syncKeycapAnchor() {
  if (!window.linePuppyWindow?.setKeycapAnchor) return;
  // The native listener handles the first key before its event reaches this renderer.
  // Keep the anchor ready throughout the intro so that first letter can appear.
  if (!enabled("typing") || isScheduledAnimationLocked() || ["taskComplete", "drag"].includes(currentState)) {
    window.linePuppyWindow.setKeycapAnchor(null);
    return;
  }
  const box = pet.getBoundingClientRect();
  // The first opaque row of the ears in pause.gif is 69/240.
  const top = petConfig.features.typing.asset === "pause.gif" ? 0.285 : 0.12;
  window.linePuppyWindow.setKeycapAnchor({
    x: box.left + box.width * 0.48, y: box.top + box.height * top, scale,
  });
}

// Electron applies the window resize asynchronously. Re-anchor after layout settles.
window.addEventListener("resize", syncKeycapAnchor);
pet.addEventListener("load", syncKeycapAnchor);

function setPetState(nextState, options = {}) {
  if (nextState !== "default" && !enabled(nextState)) return;
  if (startupPlaying && nextState !== "startup") return;
  if (isScheduledAnimationLocked() && nextState !== currentState) return;
  if (!animations[nextState]) {
    nextState = "default";
  }

  if (nextState === "default") {
    if (hasInterruptibleScheduledAnimation()) nextState = scheduledEffect;
    else if (hasTimedInteraction()) nextState = timedInteractionEffect;
    else if (isMealtime()) nextState = "mealtime";
    else if (enabled("music") && musicPlaybackState === "playing") nextState = "music";
  }

  if (!options.force && priority[nextState] < priority[currentState]) {
    return;
  }

  const img = document.querySelector("#pet");
  const nextSrc = nextState === "music" ? currentMusicAnimation().src : animations[nextState];

  if (!img) return;

  if (currentState === "scroll" && nextState !== "scroll") clearScrollEffect();
  if (currentState === "music" && nextState !== "music") clearMusicCycle();
  if (isKeyboardEffect(currentState) && nextState !== currentState) clearKeyboardEffect();

  currentState = nextState;
  syncKeycapAnchor();
  if (img.dataset.current === nextSrc && nextState !== "music" && !isKeyboardEffect(nextState)) return;
  img.dataset.current = nextSrc;
  img.src = nextState === "scroll" ? `${nextSrc}?play=${++scrollPlaybackId}`
    : nextState === "music" ? `${nextSrc}?play=${++musicPlaybackId}`
    : nextState === "typing" ? nextSrc
    : isKeyboardEffect(nextState) ? `${nextSrc}?play=${++keyboardPlaybackId}`
    : (nextState === "love520" || nextState === "love521") ? `${nextSrc}?play=${++scheduledPlaybackId}` : nextSrc;
  if (nextState === "music") startMusicCycle();
}

function isScheduledAnimationLocked() {
  return scheduledPlaying && !scheduledInterruptible;
}

function hasInterruptibleScheduledAnimation() {
  return scheduledPlaying && scheduledInterruptible;
}

function hasTimedInteraction() {
  return timedInteractionPlaying;
}

function clearMusicCycle() {
  window.clearTimeout(musicCycleTimer);
  musicCycleTimer = 0;
  if (musicLoadListener) pet.removeEventListener("load", musicLoadListener);
  if (musicErrorListener) pet.removeEventListener("error", musicErrorListener);
  musicLoadListener = null;
  musicErrorListener = null;
}

function currentMusicAnimation() {
  return MUSIC_ANIMATIONS[musicAnimationIndex];
}

function resetMusicPlaylist() {
  musicAnimationIndex = 0;
  musicCyclesPlayed = 0;
}

function startMusicCycle() {
  clearMusicCycle();
  function finishCycle() {
    if (currentState !== "music") return;
    if (musicPlaybackState === "playing") {
      musicCyclesPlayed++;
      if (musicCyclesPlayed >= currentMusicAnimation().playCount) {
        musicAnimationIndex = (musicAnimationIndex + 1) % MUSIC_ANIMATIONS.length;
        musicCyclesPlayed = 0;
        setPetState("music", { force: true });
        return;
      }
      musicCycleTimer = window.setTimeout(finishCycle, currentMusicAnimation().durationMs);
    } else {
      suppressHoverUntilLeave = isHovering;
      resetMusicPlaylist();
      setPetState("default", { force: true });
    }
  }
  musicLoadListener = () => {
    musicLoadListener = null;
    musicCycleTimer = window.setTimeout(finishCycle, currentMusicAnimation().durationMs);
  };
  musicErrorListener = () => {
    musicPlaybackState = "unknown";
    setPetState("default", { force: true });
  };
  pet.addEventListener("load", musicLoadListener, { once: true });
  pet.addEventListener("error", musicErrorListener, { once: true });
}

function handleMusicState(state) {
  if (!["playing", "paused", "idle", "blocked", "unknown"].includes(state)) return;
  musicPlaybackState = enabled("music") ? state : "idle";

  // Pause, stop, or unsupported output immediately restores the default pet.
  if (musicPlaybackState !== "playing" && currentState === "music") {
    suppressHoverUntilLeave = isHovering;
    resetMusicPlaylist();
    setPetState("default", { force: true });
  }
  updateMusicAnimation();
}

function updateMusicAnimation() {
  if (!enabled("music")) return;
  if (startupPlaying || isScheduledAnimationLocked() || isPressing || isDragging || isScaling) return;
  if (musicPlaybackState === "playing" && ["default", "mealtime", "sleep", "sleep2", "morningReading", "morningDrink", "afterWork"].includes(currentState)) {
    // Calling the default resolver here would immediately restore an
    // interruptible scheduled asset instead of allowing music to play.
    resetMusicPlaylist();
    setPetState("music", { force: true });
  }
}

function updateTimedInteractions(date = new Date()) {
  const effect = timedEffects.concat(customTimers).find(id => PetSettings.active(petConfig, id, date));
  if (!effect) {
    if (timedInteractionPlaying) stopTimedInteraction();
    return;
  }
  if (timedInteractionPlaying && timedInteractionEffect === effect) return;
  if (startupPlaying || isScheduledAnimationLocked() || isDragging || isPressing || isScaling || currentState === "taskComplete") return;
  if (timedInteractionPlaying) stopTimedInteraction(false);
  playTimedInteraction(effect);
}

function stopTimedInteraction(restore = true) {
  const wasDisplayingTimedInteraction = currentState === timedInteractionEffect;
  timedInteractionPlaying = false;
  timedInteractionEffect = "";
  if (!restore || !wasDisplayingTimedInteraction) return;
  suppressHoverUntilLeave = isHovering;
  setPetState("default", { force: true });
}

function playTimedInteraction(effect) {
  setPetState(effect, { force: true });
  timedInteractionPlaying = true;
  timedInteractionEffect = effect;
}

function updateScheduledAnimations(date = new Date()) {
  const day = `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  const minute = date.getHours() * 60 + date.getMinutes();
  const nightAnimation = NIGHTTIME_WINDOWS.find(item => PetSettings.active(petConfig, item.effect, date));
  const animation = nightAnimation || SCHEDULED_ANIMATIONS.find(item => PetSettings.active(petConfig, item.effect, date));
  if (!animation) {
    if (scheduledPlaying) stopScheduledAnimation();
    return;
  }
  const slot = `${day} ${nightAnimation ? nightAnimation.effect : time}`;
  if (failedScheduledSlot === slot) return;
  if (scheduledPlaying && scheduledEffect === animation.effect) {
    // Interruptible scheduled assets resume through setPetState("default") after
    // the interaction ends, rather than being restarted by this periodic check.
    return;
  }
  if (startupPlaying || isDragging || isPressing || isScaling || currentState === "taskComplete") return;
  if (scheduledPlaying) stopScheduledAnimation(false);
  playScheduledAnimation(animation, slot);
}

function stopScheduledAnimation(restore = true) {
  const wasDisplayingScheduledEffect = currentState === scheduledEffect;
  if (scheduledErrorListener) pet.removeEventListener("error", scheduledErrorListener);
  scheduledErrorListener = null;
  scheduledPlaying = false;
  scheduledEffect = "";
  scheduledInterruptible = false;
  if (!restore || !wasDisplayingScheduledEffect) return;
  suppressHoverUntilLeave = isHovering;
  setPetState("default", { force: true });
  if (taskCompleteAfterScheduled) {
    taskCompleteAfterScheduled = false;
    playTaskComplete();
  }
}

function playScheduledAnimation({ effect, interruptible = false }, slot) {
  clearClickEffect();
  hideCloseTip();
  scheduledErrorListener = () => {
    // An interaction may temporarily replace an interruptible scheduled asset.
    // Its own loading failure must not mark the scheduled slot as failed.
    if (currentState !== effect) return;
    failedScheduledSlot = slot;
    stopScheduledAnimation();
  };
  pet.addEventListener("error", scheduledErrorListener);
  // Keep the asset displayed until its wall-clock window ends; GIFs loop natively.
  setPetState(effect, { force: true });
  scheduledPlaying = true;
  scheduledEffect = effect;
  scheduledInterruptible = interruptible;
  syncKeycapAnchor();
}

function isKeyboardEffect(state) {
  return Object.prototype.hasOwnProperty.call(KEYBOARD_GIF_DURATION_MS, state);
}

function clearKeyboardEffect() {
  window.clearTimeout(keyboardTimer);
  keyboardTimer = 0;
  if (keyboardLoadListener) pet.removeEventListener("load", keyboardLoadListener);
  if (keyboardErrorListener) pet.removeEventListener("error", keyboardErrorListener);
  keyboardLoadListener = null;
  keyboardErrorListener = null;
}

function handleKeyboardEffect(action) {
  if (!isKeyboardEffect(action?.effect) || !enabled(action.effect)) return;
  const { effect, pressed } = action;
  keyboardPressed[effect] = Boolean(pressed);
  if (effect === "typing" && !pressed) lastTypingRelease = performance.now();
  // Key release and auto-repeat never reset the animation or cut a cycle short.
  if (!pressed || currentState === effect) return;
  if (isScheduledAnimationLocked() || isDragging || isPressing || isScaling || currentState === "taskComplete") return;
  if (startupPlaying) {
    if (effect !== "typing" || taskCompleteAfterStartup) return;
    cancelStartup();
  }
  clearClickEffect();
  clearKeyboardEffect();
  hideCloseTip();
  setPetState(effect, { force: true });
  const finish = () => {
    if (currentState !== effect) return;
    suppressHoverUntilLeave = isHovering;
    setPetState("default", { force: true });
  };
  let completedCycles = 0;
  function finishCycle() {
    if (currentState !== effect) return;
    completedCycles++;
    const typing = effect === "typing" && performance.now() - lastTypingRelease < TYPING_GAP_MS;
    if (effect === "good" ? completedCycles < GOOD_PLAY_COUNT : effect !== "undo" && (keyboardPressed[effect] || typing)) {
      keyboardTimer = window.setTimeout(finishCycle, KEYBOARD_GIF_DURATION_MS[effect]);
    } else {
      finish();
    }
  }
  keyboardLoadListener = () => {
    keyboardLoadListener = null;
    keyboardTimer = window.setTimeout(finishCycle, KEYBOARD_GIF_DURATION_MS[effect]);
  };
  keyboardErrorListener = finish;
  pet.addEventListener("load", keyboardLoadListener, { once: true });
  pet.addEventListener("error", keyboardErrorListener, { once: true });
}

function playStartupAnimation() {
  if (startupPlayed || !enabled("startup")) return;
  startupPlayed = true;
  startupPlaying = true;
  let startupTimer = 0;
  const cleanup = () => {
    window.clearTimeout(startupTimer);
    pet.removeEventListener("load", onLoad);
    pet.removeEventListener("error", finish);
    startupPlaying = false;
    cancelStartup = null;
    suppressHoverUntilLeave = isHovering;
  };
  const finish = () => {
    cleanup();
    setPetState("default", { force: true });
    if (taskCompleteAfterStartup) {
      taskCompleteAfterStartup = false;
      playTaskComplete();
    }
  };
  const onLoad = () => {
    applyScale(scale);
    startupTimer = window.setTimeout(finish, STARTUP_GIF_DURATION_MS);
  };
  cancelStartup = cleanup;
  pet.addEventListener("load", onLoad, { once: true });
  pet.addEventListener("error", finish, { once: true });
  setPetState("startup", { force: true });
}

function isMealtime(date = new Date()) {
  const minute = date.getHours() * 60 + date.getMinutes();
  return PetSettings.active(petConfig, "mealtime", date);
}

function updateMealtime() {
  if (isMealtime()) {
    if (currentState === "default") {
      hideCloseTip();
      setPetState("mealtime", { force: true });
    }
  } else if (currentState === "mealtime") {
    suppressHoverUntilLeave = isHovering;
    setPetState("default", { force: true });
  }
}

function clearScrollEffect() {
  window.clearTimeout(scrollTimer);
  scrollTimer = 0;
  if (scrollLoadListener) {
    pet.removeEventListener("load", scrollLoadListener);
    scrollLoadListener = null;
  }
}

function playScrollEffect() {
  if (!enabled("scroll")) return;
  if (startupPlaying || isScheduledAnimationLocked()) return;
  if (isDragging || isPressing || isScaling || currentState === "taskComplete") return;
  lastScrollTime = performance.now();
  // More wheel events extend playback without restarting the GIF mid-cycle.
  if (currentState === "scroll") return;
  clearClickEffect();
  hideCloseTip();
  scrollLoadListener = () => {
    scrollLoadListener = null;
    function finishCycle() {
      if (currentState !== "scroll") return;
      if (performance.now() - lastScrollTime < SCROLL_IDLE_MS) {
        scrollTimer = window.setTimeout(finishCycle, SCROLL_GIF_DURATION_MS);
        return;
      }
      suppressHoverUntilLeave = isHovering;
      setPetState("default", { force: true });
    }
    scrollTimer = window.setTimeout(finishCycle, SCROLL_GIF_DURATION_MS);
  };
  pet.addEventListener("load", scrollLoadListener, { once: true });
  setPetState("scroll", { force: true });
}

function movePetWindow(event) {
  window.linePuppyWindow?.moveTo({
    x: event.screenX - dragOffset.x,
    y: event.screenY - dragOffset.y,
    petBounds: getPetBoundsInWindow(),
  });
}

function setIgnoreMouseEvents(ignore) {
  if (ignoreMouseEvents === ignore) {
    return;
  }

  ignoreMouseEvents = ignore;
  window.linePuppyWindow?.setIgnoreMouseEvents?.(ignore);
}

function updatePointerPassthrough(event) {
  if (isDragging || isPressing || isScaling) {
    setIgnoreMouseEvents(false);
    return;
  }

  const x = Number.isFinite(event?.clientX) ? event.clientX : -1;
  const y = Number.isFinite(event?.clientY) ? event.clientY : -1;
  const target = x >= 0 && y >= 0 ? document.elementFromPoint(x, y) : null;
  const interactive = Boolean(target?.closest("#pet-hit-area, #close-tip, #controls"));
  setIgnoreMouseEvents(!interactive);
}

function getPetBoundsInWindow() {
  const bounds = pet.getBoundingClientRect();

  return {
    left: bounds.left,
    top: bounds.top,
    width: bounds.width,
    height: bounds.height,
  };
}

function playTaskComplete() {
  if (!enabled("taskComplete")) return;
  if (isScheduledAnimationLocked()) {
    taskCompleteAfterScheduled = true;
    return;
  }
  if (startupPlaying) {
    taskCompleteAfterStartup = true;
    return;
  }
  window.clearTimeout(taskCompleteTimer);
  hideCloseTip();
  setPetState("taskComplete", { force: true });

  taskCompleteTimer = window.setTimeout(() => {
    taskCompleteTimer = 0;
    restoreAfterTransientState();
  }, TASK_COMPLETE_GIF_DURATION_MS * TASK_COMPLETE_PLAY_COUNT);
}

function playHeartEffect() {
  if (!enabled("click")) return;
  if (startupPlaying || isScheduledAnimationLocked()) return;
  clearClickEffect();
  hideCloseTip();
  setPetState("click", { force: true });

  clickTimer = window.setTimeout(() => {
    clickTimer = 0;
    if (currentState === "click") {
      setPetState("default", { force: true });
    }
  }, HEART_GIF_DURATION_MS);
}

function playJumpEffect() {
  if (!enabled("hover")) return;
  if (startupPlaying || isScheduledAnimationLocked()) return;
  clearClickEffect();
  setPetState("hover", { force: true });
}

function clearClickEffect() {
  window.clearTimeout(clickTimer);
  clickTimer = 0;
}

function applyScale(nextScale) {
  scale = clamp(nextScale, MIN_SCALE, MAX_SCALE);

  const petWidth = Math.round(BASE_PET_WIDTH * scale);
  const hitAreaWidth = Math.round(BASE_HIT_AREA_WIDTH * scale);
  const hitAreaHeight = Math.round(BASE_HIT_AREA_HEIGHT * scale);

  const ratio = pet.naturalWidth > 0 ? pet.naturalHeight / pet.naturalWidth : 1;
  const petHeight = Math.round(petWidth * ratio);
  pet.style.width = `${petWidth}px`;
  pet.style.height = `${petHeight}px`;
  petShell.style.setProperty("--pet-width", `${petWidth}px`);
  petShell.style.setProperty("--pet-height", `${petHeight}px`);
  hitArea.style.width = `${hitAreaWidth}px`;
  hitArea.style.height = `${hitAreaHeight}px`;

  const nextWindowSize = {
    width: hitAreaWidth + WINDOW_PADDING_X,
    height: hitAreaHeight + WINDOW_PADDING_Y,
  };

  if (lastWindowSize.width === nextWindowSize.width && lastWindowSize.height === nextWindowSize.height) {
    return;
  }

  lastWindowSize = nextWindowSize;
  window.linePuppyWindow?.resize(nextWindowSize);
  syncKeycapAnchor();
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

function restoreAfterTransientState() {
  if (currentState === "music") return;
  if (isKeyboardEffect(currentState)) return;
  if (currentState === "scroll") return;
  if (currentState === "taskComplete" && taskCompleteTimer) {
    return;
  }

  if (isDragging) {
    return;
  }

  if (hasInterruptibleScheduledAnimation() || hasTimedInteraction()) {
    setPetState("default", { force: true });
    return;
  }

  setPetState(isMealtime() ? "mealtime" : (musicPlaybackState === "playing" ? "music" : (isHovering ? "hover" : "default")), { force: true });
}

function enterHover() {
  if (suppressHoverUntilLeave) {
    isHovering = true;
    return;
  }

  if (isHovering && currentState === "hover" && pet.dataset.current === animations.hover) {
    return;
  }

  isHovering = true;

  if (!isDragging && !isKeyboardEffect(currentState) && currentState !== "click" && currentState !== "taskComplete" && currentState !== "scroll") {
    playJumpEffect();
  }
}

function isPointerInsideHitArea(event) {
  const bounds = hitArea.getBoundingClientRect();

  return (
    event.clientX >= bounds.left &&
    event.clientX <= bounds.right &&
    event.clientY >= bounds.top &&
    event.clientY <= bounds.bottom
  );
}

function leaveHover(event) {
  if (event && isPointerInsideHitArea(event)) {
    return;
  }

  if (suppressHoverUntilLeave) {
    suppressHoverUntilLeave = false;
  }

  if (!isHovering && currentState !== "hover") {
    return;
  }

  isHovering = false;
  hideCloseTip();

  if (!isDragging && currentState !== "taskComplete" && currentState === "hover") {
    setPetState(musicPlaybackState === "playing" ? "music" : "default", { force: true });
  }
}

function updateHoverFromPointer(event) {
  if (isPointerInsideHitArea(event)) {
    enterHover();
    return;
  }

  leaveHover(event);
}

function showCloseTip(event) {
  if (!closeTip) {
    return;
  }

  const bounds = hitArea.getBoundingClientRect();
  closeTip.hidden = false;

  const maxLeft = Math.max(0, hitArea.clientWidth - closeTip.offsetWidth);
  const maxTop = Math.max(0, hitArea.clientHeight - closeTip.offsetHeight);
  const left = clamp(event.clientX - bounds.left, 0, maxLeft);
  const top = clamp(event.clientY - bounds.top, 0, maxTop);

  closeTip.style.left = `${left}px`;
  closeTip.style.top = `${top}px`;
}

function hideCloseTip() {
  if (closeTip) {
    closeTip.hidden = true;
  }
}

pet.dataset.current = "";
pet.src = animations.default;

hitArea.addEventListener("mouseenter", enterHover);
hitArea.addEventListener("mouseleave", leaveHover);
hitArea.addEventListener("pointerover", enterHover);
hitArea.addEventListener("pointerout", leaveHover);
window.addEventListener("mousemove", updateHoverFromPointer);
window.addEventListener("pointermove", updateHoverFromPointer);
window.addEventListener("pointermove", updatePointerPassthrough);
window.addEventListener("pointerdown", updatePointerPassthrough);
window.addEventListener("pointerup", updatePointerPassthrough);

hitArea.addEventListener("mousedown", (event) => {
  if (event.button !== 0) return;

  isPressing = true;
  isDragging = false;
  suppressNextClick = false;
  dragStart = {
    x: event.screenX,
    y: event.screenY,
  };
  dragOffset = {
    x: event.screenX - window.screenX,
    y: event.screenY - window.screenY,
  };
  setIgnoreMouseEvents(false);
  window.linePuppyWindow?.startDrag?.();
});

window.addEventListener("mousemove", (event) => {
  if (!isPressing) return;

  if (!isDragging) {
    const distanceX = Math.abs(event.screenX - dragStart.x);
    const distanceY = Math.abs(event.screenY - dragStart.y);

    if (distanceX < DRAG_THRESHOLD_PX && distanceY < DRAG_THRESHOLD_PX) {
      return;
    }

    isDragging = true;
    hideCloseTip();
    clearClickEffect();
    setPetState("drag", { force: true });
  }

  movePetWindow(event);
});

window.addEventListener("mouseup", () => {
  if (!isPressing) return;

  const completedDrag = isDragging;
  isPressing = false;
  isDragging = false;
  window.linePuppyWindow?.endDrag?.();

  if (!completedDrag) return;

  suppressNextClick = true;
  suppressHoverUntilLeave = true;
  isHovering = false;
  setPetState("default", { force: true });
});

hitArea.addEventListener("click", () => {
  if (isDragging || suppressNextClick) {
    suppressNextClick = false;
    return;
  }

  playHeartEffect();
});

hitArea.addEventListener("contextmenu", (event) => {
  event.preventDefault();
  showCloseTip(event);
});

closeTip.addEventListener("click", (event) => {
  event.stopPropagation();
  window.linePuppyWindow?.close();
});

["mousedown", "mouseup", "dblclick", "pointerdown", "pointerup", "contextmenu"].forEach((eventName) => {
  closeTip.addEventListener(eventName, (event) => {
    event.stopPropagation();
  });
});

hitArea.addEventListener("dblclick", (event) => {
  event.preventDefault();
  suppressNextClick = false;
});

["mousedown", "mouseup", "click", "dblclick", "pointerdown", "pointerup"].forEach((eventName) => {
  controls.addEventListener(eventName, (event) => {
    event.stopPropagation();
  });
});

scaleHandle.addEventListener("pointerdown", (event) => {
  if (event.button !== 0) return;

  event.preventDefault();
  const startX = event.screenX;
  const startY = event.screenY;
  const startScale = scale;
  const pointerId = event.pointerId;

  scaleHandle.setPointerCapture(pointerId);
  isScaling = true;
  setIgnoreMouseEvents(false);

  function dragScale(moveEvent) {
    const diagonalDelta = (moveEvent.screenX - startX + moveEvent.screenY - startY) / 2;
    applyScale(startScale + diagonalDelta / BASE_PET_WIDTH);
  }

  function stopDragScale(upEvent) {
    dragScale(upEvent);
    scaleHandle.removeEventListener("pointermove", dragScale);
    scaleHandle.removeEventListener("pointerup", stopDragScale);
    scaleHandle.removeEventListener("pointercancel", stopDragScale);

    if (scaleHandle.hasPointerCapture(pointerId)) {
      scaleHandle.releasePointerCapture(pointerId);
    }

    isScaling = false;
    window.linePuppyWindow?.persistScale(scale).catch(console.error);
    setPetState("default", { force: true });
  }

  scaleHandle.addEventListener("pointermove", dragScale);
  scaleHandle.addEventListener("pointerup", stopDragScale);
  scaleHandle.addEventListener("pointercancel", stopDragScale);
});

window.linePuppyWindow?.onTaskComplete(() => {
  playTaskComplete();
});

window.linePuppyWindow?.onScroll?.(playScrollEffect);
window.linePuppyWindow?.onKeyboardEffect?.(handleKeyboardEffect);
window.linePuppyWindow?.onMusicState?.(handleMusicState);

function applyConfig(config) {
  petConfig = PetSettings.validate(config);
  for (const id of customTimers) { delete animations[id]; delete priority[id]; }
  customTimers = Object.keys(petConfig.features).filter(id => id.startsWith("timer-"));
  for (const id of customTimers) priority[id] = 1;
  const gifSrc = asset => petConfig.customAssets[asset] ? customAssetBaseUrl + encodeURIComponent(asset) : `assets/${asset}`;
  for (const [id, value] of Object.entries(petConfig.features)) animations[id] = gifSrc(value.asset);
  const gifDuration = id => PetSettings.durations[petConfig.features[id].asset] || petConfig.customAssets[petConfig.features[id].asset]?.durationMs || 1000;
  TASK_COMPLETE_GIF_DURATION_MS = gifDuration("taskComplete");
  HEART_GIF_DURATION_MS = gifDuration("click");
  STARTUP_GIF_DURATION_MS = gifDuration("startup");
  SCROLL_GIF_DURATION_MS = gifDuration("scroll");
  for (const id of Object.keys(KEYBOARD_GIF_DURATION_MS)) KEYBOARD_GIF_DURATION_MS[id] = gifDuration(id);
  const { asset, secondAsset } = petConfig.features.music;
  [asset, secondAsset].forEach((gif, index) => {
    const animation = MUSIC_ANIMATIONS[index];
    animation.src = gifSrc(gif);
    animation.durationMs = PetSettings.durations[gif] || petConfig.customAssets[gif].durationMs;
  });
  resetMusicPlaylist();
  // Decode ahead of the first keystroke, reuse the same URL between bursts.
  if (enabled("typing") && window.Image) {
    const warm = new window.Image();
    warm.src = animations.typing;
    warm.decode().catch(() => {});
  }
  keyboardPressed.typing = false;
  lastTypingRelease = -Infinity;
  // Release locks and timers before applying changed rules.
  stopScheduledAnimation(false);
  stopTimedInteraction(false);
  clearKeyboardEffect();
  clearScrollEffect();
  clearClickEffect();
  clearMusicCycle();
  window.clearTimeout(taskCompleteTimer);
  taskCompleteTimer = 0;
  if (!enabled("music")) musicPlaybackState = "idle";
  pet.dataset.current = "";
  applyScale(petConfig.general.scale);
  if (!startupPlaying) setPetState("default", { force: true });
  updateMealtime(); updateTimedInteractions(); updateScheduledAnimations(); updateMusicAnimation();
}
window.linePuppyWindow?.onSettings(applyConfig);
(async () => {
  try {
    const data = await window.linePuppyWindow?.getSettings();
    if (data) { customAssetBaseUrl = data.assetBaseUrl || ""; applyConfig(data.settings); }
  } catch (error) { console.error("Unable to load pet settings", error); }
  // Avoid a temporary 1x layout that would clear native keys at a saved zoom.
  if (!lastWindowSize.width) applyScale(scale);
  playStartupAnimation();
  updateMealtime(); updateTimedInteractions(); updateScheduledAnimations();
  window.linePuppyWindow?.typingReady?.();
})();
window.setInterval(() => {
  updateMealtime();
  updateTimedInteractions();
  updateScheduledAnimations();
  updateMusicAnimation();
}, 1000);

window.linePuppy = {
  playTaskComplete,
  playHeartEffect,
  playJumpEffect,
  setScale: applyScale,
};

