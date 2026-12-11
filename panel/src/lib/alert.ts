// Sonido corto para avisar que un chat espera a una persona. Se genera con
// Web Audio, sin archivos. Los navegadores bloquean el audio hasta que la
// persona interactúa con la página: unlockAudio() lo habilita en el primer
// clic o tecla (y lo reactiva si el navegador lo suspende).
let ctx: AudioContext | null = null;

export function unlockAudio(): () => void {
  const unlock = () => {
    try {
      if (!ctx) ctx = new AudioContext();
      if (ctx.state === "suspended") void ctx.resume();
    } catch {
      // Sin audio disponible: el aviso queda en el título y el contador.
    }
  };
  window.addEventListener("pointerdown", unlock);
  window.addEventListener("keydown", unlock);
  return () => {
    window.removeEventListener("pointerdown", unlock);
    window.removeEventListener("keydown", unlock);
  };
}

export function playAlert(): void {
  if (!ctx || ctx.state !== "running") return;
  const start = ctx.currentTime;
  const notes = [880, 660];
  for (let i = 0; i < notes.length; i++) {
    const t = start + i * 0.25;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = notes[i];
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.22);
  }
}
