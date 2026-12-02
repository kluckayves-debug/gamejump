import { useCallback, useEffect, useRef, useState } from 'react';
import GameCanvas from './components/GameCanvas';
import { AdScreen, ContinueScreen, GameOverScreen, PauseScreen, StartScreen, WinScreen } from './components/Overlays';
import type { LevelId, Phase, RunResult } from './game/constants';
import type { Engine } from './game/engine';
import { sfx } from './game/audio';
import { hasRewardedAdProvider, showRewardedAd } from './game/ads';
import {
    clearScores,
    loadMuted,
    loadScores,
    loadUnlocked,
    saveMuted,
    saveScore,
    saveUnlocked,
    type ScoreEntry,
} from './game/storage';

export default function App() {
    const engineRef = useRef<Engine | null>(null);
    const [phase, setPhase] = useState<Phase>('menu');
    const [scores, setScores] = useState<ScoreEntry[]>(() => loadScores());
    const [result, setResult] = useState<RunResult | null>(null);
    const [highlightId, setHighlightId] = useState<string | null>(null);
    const [rank, setRank] = useState(-1);
    const [muted, setMuted] = useState(() => loadMuted());
    const [touch, setTouch] = useState(false);
    const [live, setLive] = useState({ score: 0, coins: 0, dist: 0 });
    const [continuesUsed, setContinuesUsed] = useState(0);
    const [unlocked, setUnlocked] = useState(() => loadUnlocked());
    /** 'sim' = built-in simulated ad on screen, 'sdk' = real ad network playing */
    const [adPlaying, setAdPlaying] = useState<false | 'sim' | 'sdk'>(false);
    const phaseRef = useRef<Phase>('menu');
    phaseRef.current = phase;
    const levelRef = useRef<LevelId>(1);
    const resultRef = useRef<RunResult | null>(null);
    resultRef.current = result;

    // ------------------------------------------------------------- device --
    useEffect(() => {
        const mq = window.matchMedia('(pointer: coarse)');
        setTouch(mq.matches);
        const onChange = (e: MediaQueryListEvent) => setTouch(e.matches);
        mq.addEventListener('change', onChange);
        return () => mq.removeEventListener('change', onChange);
    }, []);

    useEffect(() => {
        sfx.muted = muted;
        saveMuted(muted);
    }, [muted]);

    // -------------------------------------------------------------- actions --
    const blur = () => (document.activeElement as HTMLElement | null)?.blur?.();

    /** Start a level from its starting point (defaults to the current level). */
    const play = useCallback((level?: LevelId) => {
        blur();
        sfx.resume();
        const lv: LevelId = level ?? levelRef.current;
        levelRef.current = lv;
        setResult(null);
        setHighlightId(null);
        setRank(-1);
        setAdPlaying(false);
        engineRef.current?.startRun(lv);
    }, []);

    /** Restart the current level — always from its starting point. */
    const retry = useCallback(() => play(levelRef.current), [play]);

    /** Primary action on the end screens: Level I win → enter Level II. */
    const primary = useCallback(() => {
        const r = resultRef.current;
        if (phaseRef.current === 'won' && r?.level === 1) play(2);
        else play(levelRef.current);
    }, [play]);

    const toMenu = useCallback(() => {
        blur();
        sfx.ui();
        setResult(null);
        setHighlightId(null);
        setRank(-1);
        setAdPlaying(false);
        levelRef.current = 1;
        engineRef.current?.toMenu();
    }, []);

    const pause = useCallback(() => {
        const e = engineRef.current;
        if (!e) return;
        setLive({ score: Math.round(e.score), coins: e.coinsGot, dist: Math.round(e.dist) });
        e.pause();
    }, []);

    const resume = useCallback(() => {
        blur();
        engineRef.current?.resume();
    }, []);

    const record = useCallback((r: RunResult, won: boolean) => {
        setResult(r);
        if (won && r.level === 1) {
            saveUnlocked(2);
            setUnlocked(2);
        }
        if (r.score > 0) {
            const {
                list,
                id,
                rank: rk,
            } = saveScore({ score: r.score, coins: r.coins, distance: r.distance, won, level: r.level });
            setScores(list);
            setHighlightId(id);
            setRank(rk);
            if (rk === 0 && !won) window.setTimeout(() => sfx.best(), 220);
        } else {
            setScores(loadScores());
        }
    }, []);

    const handleGameOver = useCallback((r: RunResult) => record(r, false), [record]);
    const handleWin = useCallback((r: RunResult) => record(r, true), [record]);

    // ---------------------------------------------------------- continue --
    const handleContinueOffer = useCallback((used: number) => {
        setContinuesUsed(used);
    }, []);

    /** Player chose to watch a rewarded ad for a second chance. */
    const handleWatchAd = useCallback(() => {
        sfx.ui();
        if (hasRewardedAdProvider()) {
            // real ad network registered via setRewardedAdProvider()
            setAdPlaying('sdk');
            void showRewardedAd().then((earned) => {
                setAdPlaying(false);
                if (earned) engineRef.current?.continueRun();
                // not earned → the continue screen re-appears with a fresh timer
            });
        } else {
            setAdPlaying('sim');
        }
    }, []);

    /** Simulated ad watched to the end → revive with the power shield. */
    const handleAdComplete = useCallback(() => {
        setAdPlaying(false);
        engineRef.current?.continueRun();
    }, []);

    /** Player declined or the countdown ran out. */
    const handleDeclineContinue = useCallback(() => {
        engineRef.current?.declineContinue();
    }, []);

    // ------------------------------------------------------------ keyboard --
    useEffect(() => {
        const nudgeKeys = new Set<string>();

        const down = (e: KeyboardEvent) => {
            const eng = engineRef.current;
            if (!eng) return;
            const k = e.code;
            if (
                k === 'Space' ||
                k === 'ArrowUp' ||
                k === 'ArrowDown' ||
                k === 'ArrowLeft' ||
                k === 'ArrowRight'
            )
                e.preventDefault();
            const ph = phaseRef.current;

            switch (k) {
                case 'Space':
                case 'Enter':
                case 'KeyW':
                case 'ArrowUp':
                case 'KeyZ': {
                    if (e.repeat) return;
                    if (ph === 'menu') {
                        play(1);
                        return;
                    }
                    if (ph === 'dead' || ph === 'won') {
                        primary();
                        return;
                    }
                    if (ph === 'winning' || ph === 'continue') return;
                    if (ph === 'paused') {
                        resume();
                        return;
                    }
                    eng.pressJump();
                    return;
                }
                case 'KeyS':
                case 'ArrowDown':
                    eng.pressDive();
                    return;
                case 'KeyA':
                case 'ArrowLeft':
                    nudgeKeys.add(k);
                    eng.setNudge(-1);
                    return;
                case 'KeyD':
                case 'ArrowRight':
                    nudgeKeys.add(k);
                    eng.setNudge(1);
                    return;
                case 'KeyP':
                case 'Escape':
                    if (ph === 'playing') pause();
                    else if (ph === 'paused') resume();
                    return;
                case 'KeyR':
                    if (ph !== 'menu' && ph !== 'continue') retry();
                    return;
                case 'KeyM':
                    setMuted((m) => !m);
                    return;
            }
        };

        const up = (e: KeyboardEvent) => {
            const eng = engineRef.current;
            if (!eng) return;
            const k = e.code;
            if (k === 'Space' || k === 'KeyW' || k === 'ArrowUp' || k === 'KeyZ') eng.releaseJump();
            if (k === 'KeyA' || k === 'ArrowLeft' || k === 'KeyD' || k === 'ArrowRight') {
                nudgeKeys.delete(k);
                if (nudgeKeys.size === 0) eng.setNudge(0);
                else eng.setNudge(nudgeKeys.has('KeyD') || nudgeKeys.has('ArrowRight') ? 1 : -1);
            }
        };

        window.addEventListener('keydown', down);
        window.addEventListener('keyup', up);
        return () => {
            window.removeEventListener('keydown', down);
            window.removeEventListener('keyup', up);
        };
    }, [play, primary, retry, pause, resume]);

    // auto-pause when the tab/window loses focus
    useEffect(() => {
        const onHide = () => {
            if (phaseRef.current === 'playing') pause();
        };
        window.addEventListener('blur', onHide);
        document.addEventListener('visibilitychange', onHide);
        return () => {
            window.removeEventListener('blur', onHide);
            document.removeEventListener('visibilitychange', onHide);
        };
    }, [pause]);

    return (
        <div className="relative h-[100dvh] w-full overflow-hidden bg-[#030a18]">
            <GameCanvas
                touch={touch}
                onReady={(e) => {
                    engineRef.current = e;
                }}
                onPhase={(p) => {
                    setPhase(p);
                    const e = engineRef.current;
                    if (p === 'paused' && e) setLive({ score: Math.round(e.score), coins: e.coinsGot, dist: Math.round(e.dist) });
                    if (p === 'continue' && e) setLive({ score: Math.round(e.score), coins: e.coinsGot, dist: Math.round(e.dist) });
                }}
                onGameOver={handleGameOver}
                onWin={handleWin}
                onContinueOffer={handleContinueOffer}
                onStartRequest={() => play(1)}
                onRestartRequest={primary}
            />

            {phase === 'menu' && (
                <StartScreen
                    scores={scores}
                    onPlay={() => play(1)}
                    onPlayLevel={(lv) => play(lv)}
                    unlocked={unlocked}
                    onClear={() => {
                        clearScores();
                        setScores([]);
                        sfx.ui();
                    }}
                    muted={muted}
                    onToggleMute={() => setMuted((m) => !m)}
                    touch={touch}
                />
            )}

            {phase === 'paused' && (
                <PauseScreen
                    score={live.score}
                    coins={live.coins}
                    distance={live.dist}
                    onResume={resume}
                    onRestart={retry}
                    onMenu={toMenu}
                    muted={muted}
                    onToggleMute={() => setMuted((m) => !m)}
                />
            )}

            {phase === 'won' && result && (
                <WinScreen
                    result={result}
                    scores={scores}
                    highlightId={highlightId}
                    rank={rank}
                    onRetry={retry}
                    onNext={() => play(Math.min(3, result.level + 1) as LevelId)}
                    onMenu={toMenu}
                    touch={touch}
                />
            )}

            {phase === 'dead' && result && (
                <GameOverScreen
                    result={result}
                    scores={scores}
                    highlightId={highlightId}
                    rank={rank}
                    onRetry={retry}
                    onMenu={toMenu}
                    touch={touch}
                />
            )}

            {phase === 'continue' && !adPlaying && (
                <ContinueScreen
                    continuesUsed={continuesUsed}
                    score={live.score}
                    distance={live.dist}
                    onWatchAd={handleWatchAd}
                    onDecline={handleDeclineContinue}
                />
            )}

            {phase === 'continue' && adPlaying === 'sim' && <AdScreen onComplete={handleAdComplete} />}
        </div>
    );
}
