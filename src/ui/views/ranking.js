/**
 * @fileoverview Gamificação na interface: selo do cabeçalho, card lateral, aba de
 * Ranking & Conquistas e efeito visual de +XP.
 */
(function () {
    'use strict';

    const SP = window.SmartPlanner;
    const { Gamification } = SP;
    const { utils, store, state } = SP.UI;
    const { escapeHtml } = utils;

    function setText(id, text) {
        const el = document.getElementById(id);
        if (el) el.textContent = text;
    }

    function renderRanking() {
        const prof = state.profile;
        if (!prof) return;
        const r = prof.rankInfo;

        // Cabeçalho
        setText('headerRankTitle', r.shortTitle);
        setText('headerXpValue', `${prof.totalXp} XP`);

        // Card lateral
        const sbIconBox = document.getElementById('sidebarRankIconBox');
        if (sbIconBox) sbIconBox.className = `w-11 h-11 rounded-xl bg-gradient-to-tr ${r.gradient} flex items-center justify-center text-white text-lg font-bold shadow-md rank-badge-glow flex-shrink-0`;
        const sbIcon = document.getElementById('sidebarRankIcon');
        if (sbIcon) sbIcon.className = `fa-solid ${r.icon}`;
        setText('sidebarLevelBadge', `Nível ${r.level}`);
        setText('sidebarLeaderboardPos', `#${prof.userPosition} no Ranking`);
        setText('sidebarRankName', r.name);
        setText('sidebarCurrentXp', `${prof.totalXp} XP`);
        setText('sidebarNextXp', r.nextRank ? `Meta: ${r.nextRank.minXp} XP` : 'Elo Máximo!');
        document.getElementById('sidebarXpBar')?.setAttribute('data-progress', String(r.progressPct));
        document.getElementById('sidebarXpTrack')?.setAttribute('aria-valuenow', String(r.progressPct));
        setText('navRankingPosBadge', `#${prof.userPosition}`);

        // Destaque da aba
        const heroIconBox = document.getElementById('rankingHeroIconBox');
        if (heroIconBox) heroIconBox.className = `w-16 h-16 rounded-2xl bg-gradient-to-tr ${r.gradient} flex items-center justify-center text-white text-3xl shadow-lg rank-badge-glow flex-shrink-0`;
        const heroIcon = document.getElementById('rankingHeroIcon');
        if (heroIcon) heroIcon.className = `fa-solid ${r.icon}`;
        setText('rankingHeroLevel', `Nível ${r.level}`);
        setText('rankingHeroStanding', `#${prof.userPosition} na Liga Acadêmica`);
        setText('rankingHeroTitle', r.name);
        setText('rankingHeroCurrentXp', `${prof.totalXp} XP`);
        setText('rankingHeroNextXp', r.nextRank ? `${r.nextRank.minXp} XP` : 'MAX');
        document.getElementById('rankingHeroProgressBar')?.setAttribute('data-progress', String(r.progressPct));
        setText('rankingHeroNeededText', r.nextRank
            ? `Faltam ${r.xpNeededForNext} XP para subir para ${r.nextRank.name}`
            : 'Você atingiu a patente máxima da temporada!');
        setText('rankingHeroSubtitle', prof.streakDays > 1
            ? `🔥 ${prof.streakDays} dias seguidos concluindo atividades. Continue assim!`
            : 'Complete atividades e subtarefas para ganhar XP e subir de patente!');

        // Tabela de classificação
        const lb = document.getElementById('leaderboardContainer');
        if (lb) {
            lb.innerHTML = prof.leaderboard.map((entry) => {
                const medal = entry.position === 1
                    ? '<i class="fa-solid fa-crown text-amber-500 text-sm" aria-hidden="true"></i><span class="sr-only-a11y">1º lugar</span>'
                    : entry.position === 2
                        ? '<i class="fa-solid fa-medal text-slate-400 text-sm" aria-hidden="true"></i><span class="sr-only-a11y">2º lugar</span>'
                        : entry.position === 3
                            ? '<i class="fa-solid fa-medal text-amber-700 text-sm" aria-hidden="true"></i><span class="sr-only-a11y">3º lugar</span>'
                            : `<span class="font-mono-code text-xs text-slate-500 font-bold">#${entry.position}</span>`;
                return `
                    <li class="flex items-center justify-between p-3 rounded-xl border transition ${entry.isCurrentUser ? 'leaderboard-user-row' : 'bg-slate-50/70 border-slate-200/70'}" ${entry.isCurrentUser ? 'aria-current="true"' : ''}>
                        <div class="flex items-center gap-3 min-w-0">
                            <div class="w-6 text-center flex-shrink-0">${medal}</div>
                            <div class="w-9 h-9 rounded-xl bg-gradient-to-tr ${entry.color} text-white text-xs font-bold flex items-center justify-center flex-shrink-0" aria-hidden="true">${escapeHtml(entry.avatar)}</div>
                            <div class="min-w-0">
                                <div class="flex items-center gap-2 flex-wrap">
                                    <span class="text-xs font-bold ${entry.isCurrentUser ? 'text-brand-700' : 'text-slate-800'} truncate">${escapeHtml(entry.name)}</span>
                                    <span class="text-[10px] px-2 py-0.5 rounded-full font-semibold border ${entry.rank.badgeBg}">${escapeHtml(entry.rank.shortTitle)}</span>
                                </div>
                                <p class="text-[11px] text-slate-500 truncate">${escapeHtml(entry.course)}</p>
                            </div>
                        </div>
                        <span class="font-mono-code text-xs font-extrabold flex-shrink-0 ${entry.isCurrentUser ? 'text-indigo-600' : 'text-slate-700'}">${entry.xp} XP</span>
                    </li>`;
            }).join('');
        }

        // Conquistas
        const ach = document.getElementById('achievementsContainer');
        if (ach) {
            ach.innerHTML = prof.achievements.map((a) => `
                <li class="p-3 rounded-xl border flex items-center justify-between gap-3 transition ${a.unlocked ? 'bg-indigo-50/50 border-indigo-200' : 'bg-slate-50/60 border-slate-200/60 achievement-locked'}">
                    <div class="flex items-center gap-2.5 min-w-0">
                        <div class="w-8 h-8 rounded-lg ${a.unlocked ? 'bg-indigo-600 text-white' : 'bg-slate-200 text-slate-500'} flex items-center justify-center text-xs flex-shrink-0" aria-hidden="true">
                            <i class="fa-solid ${a.icon}"></i>
                        </div>
                        <div class="min-w-0">
                            <h4 class="text-xs font-bold text-slate-800 truncate">${escapeHtml(a.title)}</h4>
                            <p class="text-[10px] text-slate-500">${escapeHtml(a.description)}</p>
                        </div>
                    </div>
                    <span class="font-mono-code text-[11px] font-bold flex-shrink-0 ${a.unlocked ? 'text-emerald-600' : 'text-slate-500'}">
                        ${a.unlocked ? '<i class="fa-solid fa-check mr-0.5" aria-hidden="true"></i><span class="sr-only-a11y">Desbloqueada: </span>' : '<span class="sr-only-a11y">Bloqueada: </span>'}+${a.xpReward} XP
                    </span>
                </li>`).join('');
        }

        // Escada de elos
        const tiers = document.getElementById('ranksTierListContainer');
        if (tiers) {
            tiers.innerHTML = Gamification.RANKS.map((tier) => {
                const isCurrent = tier.level === r.level;
                const reached = prof.totalXp >= tier.minXp;
                return `
                    <li class="flex flex-wrap items-center justify-between gap-x-2 px-2.5 py-1.5 rounded-lg ${isCurrent ? 'bg-indigo-50 border border-indigo-200 font-bold text-indigo-900' : 'text-slate-600'}" ${isCurrent ? 'aria-current="step"' : ''}>
                        <span class="flex items-center gap-2"><i class="fa-solid ${tier.icon} ${reached ? 'text-indigo-600' : 'text-slate-400'} w-4 text-center" aria-hidden="true"></i>${escapeHtml(tier.name)}</span>
                        <span class="font-mono-code text-[11px]">${tier.minXp}+ XP</span>
                    </li>`;
            }).join('');
        }
    }

    store.registerRenderer(renderRanking);

    /** Partícula "+XP" junto ao clique (decorativa; o valor também é anunciado ao leitor de tela). */
    function xpPop(xpAmount, evt) {
        if (!xpAmount || xpAmount <= 0) return;
        utils.announce(`Você ganhou ${xpAmount} pontos de experiência`);
        const reduce = document.documentElement.classList.contains('a11y-reduce-motion');
        if (reduce) return;
        const pop = document.createElement('div');
        pop.className = 'floating-xp-pop';
        pop.setAttribute('aria-hidden', 'true');
        pop.innerHTML = `<i class="fa-solid fa-bolt text-amber-300 mr-1"></i>+${Number(xpAmount)} XP`;
        const x = evt && evt.clientX ? Math.min(window.innerWidth - 110, Math.max(20, evt.clientX - 30)) : window.innerWidth / 2 - 40;
        const y = evt && evt.clientY ? Math.max(40, evt.clientY - 15) : 120;
        pop.style.left = `${x}px`;
        pop.style.top = `${y}px`;
        document.body.appendChild(pop);
        setTimeout(() => pop.remove(), 1400);
    }

    SP.UI.effects = { xpPop };
})();
