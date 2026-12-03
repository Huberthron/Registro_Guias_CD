(() => {
    function fillMarquee() {
        const track = document.querySelector('.marquee-track');
        const groups = track ? Array.from(track.querySelectorAll('.marquee-group')) : [];
        if (groups.length !== 2) return;

        const [group, duplicate] = groups;
        const sourceLogos = Array.from(group.querySelectorAll('.marquee-logo'))
            .filter(logo => logo.dataset.marqueeCopy !== 'true');
        if (!sourceLogos.length) return;

        group.querySelectorAll('[data-marquee-copy="true"]').forEach(logo => logo.remove());
        let groupWidth = group.getBoundingClientRect().width;
        if (groupWidth <= 0) return;

        let copyIndex = 0;
        while (groupWidth < window.innerWidth + 1) {
            const copy = sourceLogos[copyIndex % sourceLogos.length].cloneNode(true);
            copy.alt = '';
            copy.dataset.marqueeCopy = 'true';
            copy.setAttribute('aria-hidden', 'true');
            group.appendChild(copy);
            copyIndex++;
            const nextWidth = group.getBoundingClientRect().width;
            if (nextWidth <= groupWidth) return;
            groupWidth = nextWidth;
        }

        duplicate.replaceChildren(...Array.from(group.children, logo => logo.cloneNode(true)));
        duplicate.setAttribute('aria-hidden', 'true');
        track.style.animationDuration = `${Math.max(32, groupWidth / 30)}s`;
    }

    fillMarquee();
    let marqueeResizeTimer;
    window.addEventListener('resize', () => {
        window.clearTimeout(marqueeResizeTimer);
        marqueeResizeTimer = window.setTimeout(fillMarquee, 120);
    });

    const frame = document.getElementById('hero-media-frame');
    const landing = document.getElementById('login-overlay');
    const loginModal = document.getElementById('login-modal');
    const slides = frame ? Array.from(frame.querySelectorAll('[data-hero-slide]')) : [];
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (!frame || !landing || !loginModal || slides.length < 2 || reducedMotion) return;

    const transitionDuration = 900;
    const imageDuration = 5000;
    let activeIndex = Math.max(0, slides.findIndex(slide => slide.classList.contains('is-active')));
    let timer = null;
    let running = false;
    let requestId = 0;

    function isLandingVisible() {
        return document.visibilityState === 'visible'
            && window.getComputedStyle(landing).display !== 'none'
            && !loginModal.open;
    }

    function ensureSlideReady(slide) {
        if (slide instanceof HTMLImageElement) {
            if (slide.dataset.src && !slide.hasAttribute('src')) {
                slide.src = slide.dataset.src;
            }
            if (slide.complete) return Promise.resolve(slide.naturalWidth > 0);

            return new Promise(resolve => {
                slide.addEventListener('load', () => resolve(true), { once: true });
                slide.addEventListener('error', () => resolve(false), { once: true });
            });
        }

        if (slide instanceof HTMLVideoElement) {
            if (slide.dataset.failed === 'true') return Promise.resolve(false);
            if (slide.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) return Promise.resolve(true);

            return new Promise(resolve => {
                let timeout;
                const finish = ready => {
                    window.clearTimeout(timeout);
                    slide.removeEventListener('canplay', handleReady);
                    slide.removeEventListener('error', handleError);
                    resolve(ready);
                };
                const handleReady = () => finish(true);
                const handleError = () => {
                    slide.dataset.failed = 'true';
                    console.error('No se pudo cargar un video de la portada:', slide.dataset.src);
                    finish(false);
                };

                slide.addEventListener('canplay', handleReady, { once: true });
                slide.addEventListener('error', handleError, { once: true });
                timeout = window.setTimeout(() => finish(slide.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA), 30000);

                if (!slide.hasAttribute('src')) {
                    slide.preload = 'auto';
                    slide.src = slide.dataset.src;
                    slide.load();
                } else {
                    slide.preload = 'auto';
                    slide.load();
                }
            });
        }

        return Promise.resolve(false);
    }

    function nextIndexFrom(index) {
        return (index + 1) % slides.length;
    }

    function scheduleNextSlide() {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => showSlide(nextIndexFrom(activeIndex)), imageDuration);
    }

    async function showSlide(index, attempts = 0) {
        if (!running || !isLandingVisible()) return;
        if (attempts >= slides.length) {
            console.error('No hay medios disponibles para mostrar en la portada.');
            return;
        }

        window.clearTimeout(timer);
        const request = ++requestId;
        const nextSlide = slides[index];
        const ready = await ensureSlideReady(nextSlide);
        if (!running || request !== requestId || !isLandingVisible()) return;
        if (!ready) {
            showSlide(nextIndexFrom(index), attempts + 1);
            return;
        }

        if (nextSlide instanceof HTMLVideoElement) {
            nextSlide.muted = true;
            nextSlide.playsInline = true;
            try {
                await nextSlide.play();
            } catch (error) {
                nextSlide.dataset.failed = 'true';
                console.error('No se pudo reproducir un video de la portada:', error);
                showSlide(nextIndexFrom(index), attempts + 1);
                return;
            }
            if (!running || request !== requestId || !isLandingVisible()) {
                nextSlide.pause();
                return;
            }
        }

        const previousSlide = slides[activeIndex];
        activeIndex = index;
        nextSlide.setAttribute('aria-hidden', 'false');
        nextSlide.classList.add('is-active');

        if (previousSlide !== nextSlide) {
            previousSlide.setAttribute('aria-hidden', 'true');
            window.setTimeout(() => {
                previousSlide.classList.remove('is-active');
                if (previousSlide instanceof HTMLVideoElement) previousSlide.pause();
            }, transitionDuration);
        }

        if (nextSlide instanceof HTMLVideoElement) {
            nextSlide.onended = () => {
                if (running && activeIndex === index) showSlide(nextIndexFrom(index));
            };
        } else {
            scheduleNextSlide();
        }
    }

    function pause() {
        running = false;
        requestId++;
        window.clearTimeout(timer);
        slides.forEach(slide => {
            if (slide instanceof HTMLVideoElement) slide.pause();
        });
    }

    function resume() {
        if (running || !isLandingVisible()) return;
        running = true;
        const activeSlide = slides[activeIndex];

        if (activeSlide instanceof HTMLVideoElement && activeSlide.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
            const activeVideoIndex = activeIndex;
            activeSlide.play().then(() => {
                if (!running || activeIndex !== activeVideoIndex || !isLandingVisible()) {
                    activeSlide.pause();
                    return;
                }
                activeSlide.onended = () => {
                    if (running && activeIndex === activeVideoIndex) {
                        showSlide(nextIndexFrom(activeIndex));
                    }
                };
            }).catch(error => {
                if (!running || activeIndex !== activeVideoIndex) return;
                activeSlide.dataset.failed = 'true';
                console.error('No se pudo reanudar un video de la portada:', error);
                showSlide(nextIndexFrom(activeIndex));
            });
        } else {
            scheduleNextSlide();
        }
    }

    const visibilityObserver = new MutationObserver(resumeOrPause);
    visibilityObserver.observe(landing, { attributes: true, attributeFilter: ['style'] });
    visibilityObserver.observe(loginModal, { attributes: true, attributeFilter: ['open'] });

    function resumeOrPause() {
        if (isLandingVisible()) resume();
        else pause();
    }

    document.addEventListener('visibilitychange', resumeOrPause);
    resumeOrPause();
})();
