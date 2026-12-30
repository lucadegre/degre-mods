/**
 * DEGRE settings pages: explanations stay hidden behind a small "i" button
 * next to the option (Luca 22/11: long texts always on screen take space
 * and make the settings look complicated). A hint marked class="hint keep"
 * stays visible: only for information nobody may miss.
 *
 * Use: <script type="module" src="../src/info-hints.mjs"></script>
 */

const CSS = `
.degre-info {
    display: inline-flex; align-items: center; justify-content: center;
    width: 1.15em; height: 1.15em; margin-left: 0.4em; flex: 0 0 auto;
    border-radius: 50%; border: 1px solid currentColor; opacity: 0.55;
    font: italic bold 0.75em/1 Georgia, serif; cursor: pointer; user-select: none;
}
.degre-info:hover, .degre-info.open { opacity: 1; }
.degre-info-row { display: flex; justify-content: flex-end; margin: -2px 0 2px; }
.hint.degre-collapsed, .note.degre-collapsed { display: none !important; }
`;

function setup() {
    const style = document.createElement('style');
    style.textContent = CSS;
    document.head.appendChild(style);
    for (const hint of document.querySelectorAll('.hint:not(.keep), .note:not(.keep)')) {
        if (!hint.textContent.trim()) {
            continue;
        }
        hint.classList.add('degre-collapsed');
        const btn = document.createElement('span');
        btn.className = 'degre-info';
        btn.textContent = 'i';
        btn.title = 'More information';
        btn.addEventListener('click', ev => {
            ev.preventDefault();
            ev.stopPropagation();
            const open = hint.classList.toggle('degre-collapsed') === false;
            btn.classList.toggle('open', open);
        });
        // next to the option it explains (the label just before), else on its own row
        // walk back over buttons rows, test results and kept hints to the option
        let prev = hint.previousElementSibling;
        while (prev && prev.tagName !== 'LABEL' && !prev.matches('.title, hr, h1, h2, h3') &&
               !prev.classList.contains('degre-info-row')) {
            prev = prev.previousElementSibling;
        }
        if (prev && prev.tagName === 'LABEL' && !prev.querySelector('.degre-info')) {
            const key = prev.querySelector('key');
            (key || prev).appendChild(btn);
        } else {
            const row = document.createElement('div');
            row.className = 'degre-info-row';
            row.appendChild(btn);
            hint.before(row);
        }
    }
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', setup);
} else {
    setup();
}
