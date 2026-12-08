(() => {
      "use strict";

      const VIDEO_BASE = "https://d8j0ntlcm91z4.cloudfront.net/user_38xzZboKViGWJOttwIXH07lWA1P/";
      const VIDEO_URLS = {
        v1: VIDEO_BASE + "hf_20261207_101100_be181c71-43a7-49fb-9163-74f738ce90b0.mp4",
        v2: VIDEO_BASE + "hf_20261207_101106_06ae99a9-ec0e-4c96-a16c-732b1b7be740.mp4",
        v3: VIDEO_BASE + "hf_20261207_101115_c5e37ed3-30ee-4cbb-aa8e-8ce0c85928b7.mp4"
      };
      const IMAGE_FILES = {
        p1: "hf_20261207_100602_f6aa3c5b-8b20-43d7-bb29-bcbc21d50734.png",
        p2: "hf_20261207_101008_887ccbed-ae6e-4b1d-b420-4ecac16f72d8.png",
        p2e: "hf_20261207_100827_d2632668-9a7d-406c-b337-b6bf1a029ac4.png",
        p3: "hf_20261207_100834_3b223815-0126-4e4c-b443-b35393ccab6b.png",
        p3e: "hf_20261207_100612_9b2499f5-9b04-4921-978c-6268d672717f.png"
      };
      const imageUrl = (file) =>
        "https://images.higgs.ai/?default=1&output=webp&url=" +
        encodeURIComponent(VIDEO_BASE + file) + "&w=1920&q=85";

      const pages = document.getElementById("pages");
      const sections = Array.from(document.querySelectorAll(".sec"));
      const frames = Array.from(document.querySelectorAll(".frame"));
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
      const mobileQuery = () => window.innerWidth <= 820 || window.innerWidth / window.innerHeight < 0.8;
      const videos = {
        v1: [document.getElementById("v1a"), document.getElementById("v1b")],
        v2: document.getElementById("v2"),
        v3: document.getElementById("v3")
      };
      const images = {};
      let currentIndex = 0;
      let lastStepAt = 0;
      let queuedDirection = 0;
      let queueTimer = 0;
      let resizeTimer = 0;
      let transitionTimer = 0;
      let timers = [];
      let touchStart = null;
      let loopState = { current: 0, fading: false, fadeStart: 0 };
      let s1Started = false;
      let keyer1;
      let keyer2;

      Object.keys(IMAGE_FILES).forEach((key) => {
        const image = new Image();
        image.crossOrigin = "anonymous";
        image.decoding = "async";
        image.src = imageUrl(IMAGE_FILES[key]);
        images[key] = image;
      });

      function setVideoSource(video, url, poster) {
        video.crossOrigin = "anonymous";
        video.muted = true;
        video.playsInline = true;
        video.preload = "auto";
        if (poster) video.poster = poster;
        video.addEventListener("error", () => {
          console.warn("Cave Ostara video could not be loaded:", url, video.error);
        });
        video.src = url;
        video.load();
      }

      function makeKeyer(canvas, firstPoster, secondPoster) {
        const gl = canvas.getContext("webgl", {
          alpha: true,
          premultipliedAlpha: true,
          antialias: false,
          depth: false,
          stencil: false
        });
        if (!gl) {
          canvas.dataset.error = "WebGL is unavailable; chroma-keyed footage cannot be rendered.";
          console.error(canvas.dataset.error);
          return null;
        }

        const vertexSource = `
          attribute vec2 position;
          varying vec2 uv;
          void main() {
            uv = (position + 1.0) * 0.5;
            gl_Position = vec4(position, 0.0, 1.0);
          }
        `;
        const fragmentSource = `
          precision mediump float;
          varying vec2 uv;
          uniform sampler2D A;
          uniform sampler2D B;
          uniform float mixValue;
          vec4 keyColor(vec3 c) {
            vec3 K = vec3(.012, .675, .26);
            float d = c.g - max(c.r, c.b);
            float a = 1.0 - smoothstep(.07, .25, d);
            vec3 f = a > .004 ? clamp((c - (1.0 - a) * K) / a, 0.0, 1.0) : vec3(0.0);
            f.g = min(f.g, max(f.r, f.b));
            return vec4(f * a, a);
          }
          void main() {
            vec4 a = keyColor(texture2D(A, uv).rgb);
            vec4 b = keyColor(texture2D(B, uv).rgb);
            float edge = step(.004, uv.x) * step(uv.x, .996) * step(.004, uv.y) * step(uv.y, .996);
            gl_FragColor = mix(a, b, mixValue) * edge;
          }
        `;

        function compile(type, source) {
          const shader = gl.createShader(type);
          gl.shaderSource(shader, source);
          gl.compileShader(shader);
          if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
            const message = gl.getShaderInfoLog(shader);
            gl.deleteShader(shader);
            throw new Error("Chroma-key shader compilation failed: " + message);
          }
          return shader;
        }

        let program;
        try {
          program = gl.createProgram();
          gl.attachShader(program, compile(gl.VERTEX_SHADER, vertexSource));
          gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragmentSource));
          gl.linkProgram(program);
          if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
            throw new Error("Chroma-key program linking failed: " + gl.getProgramInfoLog(program));
          }
        } catch (error) {
          canvas.dataset.error = error.message;
          console.error(error);
          return null;
        }

        gl.useProgram(program);
        const buffer = gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
        gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
        const position = gl.getAttribLocation(program, "position");
        gl.enableVertexAttribArray(position);
        gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);

        const textureSlots = [gl.createTexture(), gl.createTexture()];
        const uploaded = [null, null];
        textureSlots.forEach((texture, index) => {
          gl.activeTexture(index === 0 ? gl.TEXTURE0 : gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, texture);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.uniform1i(gl.getUniformLocation(program, index === 0 ? "A" : "B"), index);
        });

        function upload(slot, source) {
          if (!source || (source instanceof HTMLVideoElement && source.readyState < 2)) return;
          if (source instanceof HTMLImageElement && !source.complete) return;
          if (source === uploaded[slot] && !(source instanceof HTMLVideoElement)) return;
          gl.activeTexture(slot === 0 ? gl.TEXTURE0 : gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, textureSlots[slot]);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
          try {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
            uploaded[slot] = source;
          } catch (error) {
            console.warn("Chroma-key texture upload failed:", error);
          }
        }

        return {
          canvas,
          gl,
          mixValue: 0,
          draw(sourceA, sourceB, mixValue) {
            const rect = canvas.getBoundingClientRect();
            const dpr = Math.min(window.devicePixelRatio || 1, 2);
            const width = Math.max(1, Math.round(rect.width * dpr));
            const height = Math.max(1, Math.round(rect.height * dpr));
            if (canvas.width !== width || canvas.height !== height) {
              canvas.width = width;
              canvas.height = height;
              gl.viewport(0, 0, width, height);
            }
            gl.clearColor(0, 0, 0, 0);
            gl.clear(gl.COLOR_BUFFER_BIT);
            upload(0, sourceA);
            upload(1, sourceB);
            gl.useProgram(program);
            gl.uniform1f(gl.getUniformLocation(program, "mixValue"), mixValue);
            gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          },
          swap() {
            const previousTexture = textureSlots[0];
            textureSlots[0] = textureSlots[1];
            textureSlots[1] = previousTexture;
            const previousSource = uploaded[0];
            uploaded[0] = uploaded[1];
            uploaded[1] = previousSource;
          }
        };
      }

      function play(video) {
        if (reducedMotion.matches) return;
        const result = video.play();
        if (result && typeof result.catch === "function") {
          result.catch((error) => console.warn("Cave Ostara video playback did not start:", error));
        }
      }

      function pause(video, reset) {
        video.pause();
        if (reset) {
          try { video.currentTime = 0; } catch (error) { /* Metadata may not be ready yet. */ }
        }
      }

      function clearTimers() {
        timers.forEach(window.clearTimeout);
        timers = [];
        window.clearTimeout(transitionTimer);
      }

      function schedule(callback, delay) {
        const timer = window.setTimeout(callback, delay);
        timers.push(timer);
        return timer;
      }

      function setLineVisible(line, visible, delayStep, initialDelay) {
        const chars = Array.from(line.children);
        chars.forEach((char, index) => {
          char.classList.toggle("is-visible", visible);
          char.style.transitionDelay = visible ? `${initialDelay + index * delayStep}ms` : "0ms";
        });
      }

      function revealSection(index) {
        clearTimers();
        if (reducedMotion.matches) {
          document.querySelectorAll(".char").forEach((char) => char.classList.add("is-visible"));
          videos.v1.forEach((video) => pause(video, false));
          pause(videos.v2, false);
          pause(videos.v3, false);
          return;
        }

        if (index !== 0) videos.v1.forEach((video) => pause(video, false));
        if (index !== 1) pause(videos.v2, false);
        if (index !== 2) pause(videos.v3, false);

        if (index === 0) {
          const [current, next] = videos.v1;
          if (!s1Started) {
            pause(current, true);
            pause(next, true);
            s1Started = true;
          } else {
            pause(next, false);
            loopState.fading = false;
          }
          play(current);
        } else if (index === 1) {
          const lines = sections[1].querySelectorAll(".line");
          lines.forEach((line) => setLineVisible(line, false, 0, 0));
          pause(videos.v2, true);
          schedule(() => play(videos.v2), 450);
          schedule(() => setLineVisible(lines[0], true, 30, 0), 495);
          schedule(() => setLineVisible(lines[1], true, 30, 0), 780);
        } else {
          pause(videos.v3, true);
          videos.v3.playbackRate = 1.35;
          play(videos.v3);
        }
      }

      function goTo(index, direct) {
        const next = Math.max(0, Math.min(sections.length - 1, index));
        if (next === currentIndex) return;
        clearTimers();
        currentIndex = next;
        lastStepAt = performance.now();
        pages.style.transitionDuration = reducedMotion.matches ? "0ms" : "900ms";
        pages.style.transform = `translate3d(0, ${-next * window.innerHeight}px, 0)`;
        revealSection(next);
        if (direct) {
          queuedDirection = 0;
          window.clearTimeout(queueTimer);
        }
      }

      function requestStep(direction) {
        const now = performance.now();
        if (now - lastStepAt < 1100) {
          queuedDirection = direction;
          window.clearTimeout(queueTimer);
          queueTimer = window.setTimeout(() => {
            const queued = queuedDirection;
            queuedDirection = 0;
            if (queued) goTo(currentIndex + queued, false);
          }, Math.max(0, 1100 - (now - lastStepAt)));
          return;
        }
        goTo(currentIndex + direction, false);
      }

      function layout() {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        document.documentElement.style.setProperty("--vh", `${vh}px`);
        const mobile = mobileQuery();
        const designWidth = vw < 600 ? 780 : 1050;
        frames.forEach((frame) => {
          const designHeight = Number(frame.dataset.height);
          let scale;
          let x = 0;
          let y = 0;
          if (!mobile) {
            scale = Math.min(vw / 1440, vh / designHeight);
            x = (vw - 1440 * scale) / 2;
            y = (vh - designHeight * scale) / 2;
            frame.style.height = `${designHeight}px`;
          } else {
            scale = vw / designWidth;
            x = (designWidth - 1440) * scale / 2;
            frame.style.height = `${vh / scale}px`;
          }
          frame.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
          const ox = x / scale;
          const oy = y / scale;
          frame.querySelectorAll(".pin-left-top").forEach((el) => { el.style.translate = mobile ? "0 0" : `${-ox}px ${-oy}px`; });
          frame.querySelectorAll(".pin-right-top").forEach((el) => { el.style.translate = mobile ? "0 0" : `${ox}px ${-oy}px`; });
          frame.querySelectorAll(".pin-left-x").forEach((el) => { el.style.translate = mobile ? "0 0" : `${-ox}px 0`; });
          frame.querySelectorAll(".pin-top").forEach((el) => { el.style.translate = mobile ? "0 0" : `0 ${-oy}px`; });
          frame.querySelectorAll(".pin-bottom").forEach((el) => { el.style.translate = mobile ? "0 0" : `0 ${oy}px`; });
          frame.querySelectorAll(".pin-right-bottom").forEach((el) => { el.style.translate = mobile ? "0 0" : `${ox}px ${oy}px`; });
          if (mobile) layoutMobile(frame, designWidth, scale, vh, (1440 - designWidth) / 2);
          else {
            resetMobile(frame);
            const ageing = frame.querySelector(".headline--ageing");
            if (ageing) {
              const lines = ageing.querySelectorAll(".line");
              lines[0].style.top = "0px";
              fitLinePair(ageing, 1330, 157, 0.8);
            }
            const separation = frame.querySelector(".headline--separation");
            if (separation) {
              const lines = separation.querySelectorAll(".line");
              lines[0].style.top = "0px";
              fitLinePair(separation, 1360, 172, 0.84);
            }
            const tagline = frame.querySelector(".tagline");
            if (tagline) fitElement(tagline, 1330, 86);
          }
        });
        pages.style.transform = `translate3d(0, ${-currentIndex * vh}px, 0)`;
      }

      function setBox(el, left, top, width, height) {
        if (left !== null) el.style.left = `${left}px`;
        if (top !== null) el.style.top = `${top}px`;
        if (width !== null) el.style.width = `${width}px`;
        if (height !== null) el.style.height = `${height}px`;
      }

      function layoutMobile(frame, designWidth, scale, vh, mobileShift) {
        const height = vh / scale;
        const isAgeing = frame.classList.contains("frame--ageing");
        const isSeparation = frame.classList.contains("frame--separation");
        const isBoard = frame.classList.contains("frame--board");
        const leftInset = 40 / scale;
        const burgerWidth = 40.5 / scale;

        const logo = frame.querySelector(".logo");
        if (logo) {
          logo.style.left = `${leftInset + mobileShift}px`;
          logo.style.top = `${34 / scale}px`;
          logo.style.fontSize = `${62 / scale}px`;
        }
        const burger = frame.querySelector(".burger");
        if (burger) {
          burger.style.left = `${designWidth - leftInset - burgerWidth + mobileShift}px`;
          burger.style.top = `${52 / scale}px`;
          burger.style.width = `${40.5 / scale}px`;
          burger.style.height = `${24.3 / scale}px`;
          burger.querySelectorAll("span").forEach((bar) => {
            bar.style.width = `${40.5 / scale}px`;
            bar.style.height = `${2.7 / scale}px`;
          });
        }
        frame.querySelectorAll(".nav-links, .nav-reserve, .brand, .nav-divider").forEach((el) => {
          el.style.display = "none";
        });
        frame.querySelectorAll(".menu-panel").forEach((panel) => {
          panel.style.right = `${leftInset + mobileShift}px`;
          panel.style.top = `${100 / scale}px`;
        });

        if (isAgeing) {
          const label = frame.querySelector(".section-label--ageing");
          const headline = frame.querySelector(".headline--ageing");
          const lines = Array.from(headline.querySelectorAll(".line"));
          label.style.top = `${110 / scale}px`;
          label.style.fontSize = `${27 / scale}px`;
          headline.style.top = "340px";
          headline.style.fontSize = "157px";
          headline.style.width = "1440px";
          headline.style.left = "0";
          setBox(frame.querySelector("#key1"), null, Math.max(-35, headline.offsetTop - 150), null, 885);
          const cta = frame.querySelector(".cta-enter");
          cta.style.left = `${25 / scale + mobileShift}px`;
          cta.style.top = `${height - 118 / scale}px`;
          cta.style.fontSize = `${18.5 / scale}px`;
          cta.style.gap = `${14 / scale}px`;
          cta.style.paddingBottom = `${9 / scale}px`;
          const chat = frame.querySelector(".chat-button");
          chat.style.left = `${designWidth - 25 / scale - 74 / scale + mobileShift}px`;
          chat.style.top = `${height - 118 / scale}px`;
          chat.style.width = `${74 / scale}px`;
          chat.style.height = `${74 / scale}px`;
          const svg = chat.querySelector("svg");
          svg.style.width = `${32 / scale}px`;
          svg.style.height = `${29 / scale}px`;
          headline.dataset.maxWidth = String(designWidth - 110);
          fitLinePair(headline, Number(headline.dataset.maxWidth), 157, 0.8);
          fitElement(label, designWidth - 80, 27 / scale);
          lines[0].style.top = "0px";
        }

        if (isSeparation) {
          const label = frame.querySelector(".section-label--separation");
          const headline = frame.querySelector(".headline--separation");
          const [first, second] = headline.querySelectorAll(".line");
          label.style.left = `${40 / scale + mobileShift}px`;
          label.style.top = "220px";
          label.style.fontSize = `${26 / scale}px`;
          fitElement(label, designWidth - 120, 26 / scale);
          headline.style.left = `${38 + mobileShift}px`;
          headline.style.top = "340px";
          headline.dataset.maxWidth = String(designWidth - 100);
          const size = fitLinePair(headline, Number(headline.dataset.maxWidth), 172, 0.84);
          const key = frame.querySelector("#key2");
          const canvasScale = Math.min(1, (window.innerWidth + 180) / 1150);
          const keyWidth = 1508 * canvasScale;
          const keyHeight = 848 * canvasScale;
          const keyTop = 190 + 1.7 * size - 210;
          setBox(key, (1440 - keyWidth) / 2, keyTop, keyWidth, keyHeight);
          const shadow = frame.querySelector(".floor-shadow");
          setBox(shadow, (1440 - 780 * canvasScale) / 2, keyTop + 735 * canvasScale, 780 * canvasScale, 60 * canvasScale);
          shadow.style.transform = `scale(${canvasScale})`;
          const dots = frame.querySelector(".dots");
          const dotCount = dots.querySelectorAll(".dot").length;
          const dotsWidth = dotCount * 12 + (dotCount - 1) * 15;
          dots.style.left = `${720 - dotsWidth / (2 * scale)}px`;
          dots.style.top = `${Math.min(height - 35 / scale, keyTop + 800 * canvasScale)}px`;
          setMobileDots(dots, scale);
          first.style.top = "0px";
          second.style.top = `${size * 0.84}px`;
        }

        if (isBoard) {
          const monogram = frame.querySelector(".monogram");
          monogram.style.left = `${leftInset + mobileShift}px`;
          monogram.style.top = `${34 / scale}px`;
          monogram.style.fontSize = `${62 / scale}px`;
          const copy = frame.querySelector(".copy-block");
          const label = frame.querySelector(".section-label--board");
          const title = frame.querySelector(".board-title");
          const body = frame.querySelector(".board-copy");
          const button = frame.querySelector(".read-more");
          const blockHeight = 340 / scale;
          const copyTop = Math.max(35 / scale, (height - blockHeight) / 2 + 20);
          copy.style.left = `${40 / scale + mobileShift}px`;
          copy.style.top = `${copyTop}px`;
          copy.style.width = `${designWidth - 120}px`;
          label.style.fontSize = `${26 / scale}px`;
          label.style.marginBottom = `${15 / scale}px`;
          fitElement(label, designWidth - 120, 26 / scale);
          title.style.fontSize = `${104 / scale}px`;
          title.style.marginBottom = `${17 / scale}px`;
          fitElement(title, designWidth - 120, 104 / scale);
          body.style.fontSize = `${30 / scale}px`;
          body.style.lineHeight = `${42 / scale}px`;
          body.style.whiteSpace = "nowrap";
          fitElement(body, designWidth - 120, 30 / scale);
          button.style.width = `${250 / scale}px`;
          button.style.height = `${64 / scale}px`;
          button.style.marginTop = `${26 / scale}px`;
          button.style.fontSize = `${21 / scale}px`;
          const video = frame.querySelector(".video-board");
          const videoScale = Math.min(1.05, (window.innerWidth + 160) / 980);
          setBox(video, 720 - 915 * videoScale, copyTop + 225 / scale, 1448 * videoScale, 814 * videoScale);
          const dots = frame.querySelector(".dots");
          const dotCount = dots.querySelectorAll(".dot").length;
          const dotsWidth = dotCount * 12 + (dotCount - 1) * 15;
          dots.style.left = `${720 - dotsWidth / (2 * scale)}px`;
          dots.style.top = `${copyTop + 225 / scale + 650 * videoScale}px`;
          setMobileDots(dots, scale);
          const tagline = frame.querySelector(".tagline");
          tagline.style.top = `${Math.min(height - 130 / scale, copyTop + 225 / scale + 650 * videoScale + 90 / scale)}px`;
          tagline.style.fontSize = "86px";
          tagline.dataset.maxWidth = String(designWidth - 50);
          fitElement(tagline, Number(tagline.dataset.maxWidth), 86);
        }
      }

      function setMobileDots(container, scale) {
        container.style.gap = `${15 / scale}px`;
        container.querySelectorAll(".dot").forEach((dot) => {
          dot.style.width = `${12 / scale}px`;
          dot.style.height = `${12 / scale}px`;
          dot.style.borderWidth = `${1.4 / scale}px`;
        });
      }

      function resetMobile(frame) {
        frame.querySelectorAll(".nav-links, .nav-reserve, .brand, .nav-divider, .monogram").forEach((el) => {
          el.style.display = "";
        });
        frame.querySelectorAll(".menu-panel").forEach((panel) => {
          panel.style.right = "";
          panel.style.top = "";
        });
        frame.querySelectorAll(".logo, .monogram, .burger, .burger span, .section-label, .headline, .cta-enter, .chat-button, .floor-shadow, .dots, .dot, .copy-block, .board-title, .board-copy, .read-more, .video-board, .tagline").forEach((el) => {
          ["left", "top", "width", "height", "fontSize", "gap", "paddingBottom", "marginBottom", "marginTop", "lineHeight", "transform", "whiteSpace", "borderWidth"].forEach((prop) => {
            el.style[prop] = "";
          });
        });
        frame.querySelectorAll(".line").forEach((line, index) => {
          line.style.top = "";
          const headline = line.closest(".headline");
          if (headline && headline.classList.contains("headline--ageing") && index % 2 === 1) line.style.top = "126px";
          if (headline && headline.classList.contains("headline--separation") && index % 2 === 1) line.style.top = "144px";
        });
        frame.querySelectorAll(".keyed").forEach((canvas) => {
          canvas.style.left = "";
          canvas.style.top = "";
          canvas.style.width = "";
          canvas.style.height = "";
        });
        const headline1 = frame.querySelector(".headline--ageing");
        if (headline1) headline1.style.fontSize = "157px";
        const headline2 = frame.querySelector(".headline--separation");
        if (headline2) headline2.style.fontSize = "172px";
        const tagline = frame.querySelector(".tagline");
        if (tagline) tagline.style.fontSize = "86px";
      }

      function textWidth(element) {
        const range = document.createRange();
        range.selectNodeContents(element);
        const transform = getComputedStyle(element.closest(".frame")).transform;
        const scaleMatch = transform.match(/^matrix\(([^,]+)/);
        const scale = scaleMatch ? Number(scaleMatch[1]) : 1;
        return range.getBoundingClientRect().width / scale;
      }

      function fitLinePair(headline, maxWidth, baseSize, gapRatio) {
        const lines = Array.from(headline.querySelectorAll(".line"));
        headline.style.fontSize = `${baseSize}px`;
        const width = Math.max(...lines.map(textWidth));
        const size = width > maxWidth ? baseSize * maxWidth / width : baseSize;
        headline.style.fontSize = `${size}px`;
        lines.forEach((line) => { line.style.fontSize = `${size}px`; });
        if (lines[1]) lines[1].style.top = `${size * gapRatio}px`;
        return size;
      }

      function fitElement(element, maxWidth, baseSize) {
        element.style.fontSize = `${baseSize}px`;
        const width = textWidth(element);
        if (width > maxWidth) element.style.fontSize = `${baseSize * maxWidth / width}px`;
      }

      function splitHeadlines() {
        document.querySelectorAll(".line").forEach((line) => {
          const text = line.dataset.text;
          line.replaceChildren();
          Array.from(text).forEach((character) => {
            const span = document.createElement("span");
            span.className = "char";
            span.textContent = character === " " ? "\u00a0" : character;
            span.setAttribute("aria-hidden", "true");
            line.appendChild(span);
          });
        });
      }

      function initialHeadlineReveal() {
        if (reducedMotion.matches) {
          document.querySelectorAll(".char").forEach((char) => char.classList.add("is-visible"));
          return;
        }
        const lines = sections[0].querySelectorAll(".line");
        setLineVisible(lines[0], true, 35, 150);
        setLineVisible(lines[1], true, 35, 450);
        window.setTimeout(() => document.body.classList.add("ready"), 0);
        window.setTimeout(() => {
          document.querySelectorAll(".fade").forEach((el) => { el.style.transitionDelay = "0ms"; });
        }, 3500);
      }

      function nearestVisibleSection() {
        const transform = getComputedStyle(pages).transform;
        if (!transform || transform === "none") return 0;
        const values = transform.match(/matrix3d?\(([^)]+)\)/);
        if (!values) return currentIndex;
        const parts = values[1].split(",").map(Number);
        const y = parts.length === 16 ? parts[13] : parts[5];
        return Math.max(0, Math.min(2, Math.round(-y / window.innerHeight)));
      }

      function videoSource(video, posterImage) {
        return video.readyState >= 2 ? video : posterImage;
      }

      function render() {
        const visible = nearestVisibleSection();
        if (visible === 0 && keyer1) {
          const now = performance.now();
          const current = videos.v1[loopState.current];
          const nextIndex = 1 - loopState.current;
          const next = videos.v1[nextIndex];
          if (!reducedMotion.matches && current.readyState >= 2 && current.currentTime >= (122 / 25 - .2) && !loopState.fading) {
            pause(next, true);
            play(next);
            loopState.fading = true;
            loopState.fadeStart = now;
          }
          let mix = 0;
          if (loopState.fading) {
            mix = Math.min(1, (now - loopState.fadeStart) / 200);
            if (mix >= 1) {
              keyer1.swap();
              pause(current, false);
              loopState.current = nextIndex;
              loopState.fading = false;
              mix = 0;
            }
          }
          const a = reducedMotion.matches ? images.p1 : videoSource(videos.v1[loopState.current], images.p1);
          const b = reducedMotion.matches ? images.p1 : videoSource(videos.v1[1 - loopState.current], images.p1);
          keyer1.draw(a, b, mix);
        } else if (visible === 1 && keyer2) {
          const source = reducedMotion.matches ? images.p2e : videoSource(videos.v2, images.p2);
          keyer2.draw(source, source, 0);
        }
        window.requestAnimationFrame(render);
      }

      function setupNavigation() {
        document.querySelectorAll("[data-go]").forEach((link) => {
          link.addEventListener("click", (event) => {
            event.preventDefault();
            const index = Number(link.dataset.go);
            closeMenus();
            goTo(index, true);
          });
        });

        document.querySelectorAll(".burger").forEach((button) => {
          button.addEventListener("click", () => {
            const panel = button.parentElement.querySelector(".menu-panel");
            const opening = panel.hidden;
            closeMenus();
            panel.hidden = !opening;
            button.setAttribute("aria-expanded", String(opening));
          });
        });
      }

      function closeMenus() {
        document.querySelectorAll(".menu-panel").forEach((panel) => { panel.hidden = true; });
        document.querySelectorAll(".burger").forEach((button) => button.setAttribute("aria-expanded", "false"));
      }

      function setupContact() {
        const dialog = document.getElementById("contactDialog");
        const close = dialog.querySelector(".dialog-close");
        document.querySelectorAll(".chat-button").forEach((button) => {
          button.addEventListener("click", () => {
            dialog.hidden = false;
            close.focus();
          });
        });
        close.addEventListener("click", () => { dialog.hidden = true; });
        dialog.addEventListener("click", (event) => {
          if (event.target === dialog) dialog.hidden = true;
        });
        document.addEventListener("keydown", (event) => {
          if (event.key === "Escape") {
            dialog.hidden = true;
            closeMenus();
          }
        });
      }

      function setupInput() {
        let wheelHistory = [];
        let previousMagnitude = null;
        let armed = true;
        let lastWheelEvent = 0;
        window.addEventListener("wheel", (event) => {
          event.preventDefault();
          const multiplier = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? window.innerHeight : 1;
          const delta = event.deltaY * multiplier;
          const magnitude = Math.abs(delta);
          if (magnitude < 1) return;
          const now = performance.now();
          if (now - lastWheelEvent > 180) {
            wheelHistory = [];
            previousMagnitude = null;
            armed = true;
          }
          lastWheelEvent = now;
          if (previousMagnitude !== null && magnitude < previousMagnitude * .97) armed = true;
          const recent = wheelHistory.slice(-4);
          const average = recent.length ? recent.reduce((sum, item) => sum + item, 0) / recent.length : 0;
          const impulse = armed && (!recent.length || magnitude > average * 1.35 + 2);
          const sustained = wheelHistory.length >= 2 && magnitude >= average * .98 && magnitude >= 8 && now - lastStepAt >= 1100;
          if (impulse) {
            armed = false;
            requestStep(Math.sign(delta));
          } else if (sustained) {
            requestStep(Math.sign(delta));
          }
          wheelHistory.push(magnitude);
          if (wheelHistory.length > 8) wheelHistory.shift();
          previousMagnitude = magnitude;
        }, { passive: false });

        window.addEventListener("keydown", (event) => {
          const target = event.target;
          if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
          if (["ArrowDown", "PageDown", " "].includes(event.key)) {
            event.preventDefault();
            requestStep(1);
          } else if (["ArrowUp", "PageUp"].includes(event.key)) {
            event.preventDefault();
            requestStep(-1);
          } else if (event.key === "Home") {
            event.preventDefault();
            goTo(0, true);
          } else if (event.key === "End") {
            event.preventDefault();
            goTo(2, true);
          }
        });

        document.addEventListener("touchstart", (event) => {
          if (event.touches.length === 1) touchStart = { x: event.touches[0].clientX, y: event.touches[0].clientY };
        }, { passive: true });
        document.addEventListener("touchmove", (event) => {
          if (touchStart) event.preventDefault();
        }, { passive: false });
        document.addEventListener("touchend", (event) => {
          if (!touchStart || !event.changedTouches.length) return;
          const dy = event.changedTouches[0].clientY - touchStart.y;
          if (Math.abs(dy) >= 40) requestStep(dy < 0 ? 1 : -1);
          touchStart = null;
        }, { passive: true });
      }

      function setupVideos() {
        videos.v1.forEach((video) => setVideoSource(video, VIDEO_URLS.v1));
        setVideoSource(videos.v2, VIDEO_URLS.v2);
        setVideoSource(videos.v3, VIDEO_URLS.v3, imageUrl(IMAGE_FILES[reducedMotion.matches ? "p3e" : "p3"]));
        videos.v3.addEventListener("ended", () => videos.v3.pause());
      }

      function setupReducedMotion() {
        reducedMotion.addEventListener("change", () => window.location.reload());
      }

      async function start() {
        setupVideos();
        splitHeadlines();
        setupNavigation();
        setupContact();
        setupInput();
        setupReducedMotion();
        layout();

        const fontReady = document.fonts ? document.fonts.ready : Promise.resolve();
        await Promise.race([fontReady, new Promise((resolve) => window.setTimeout(resolve, 2500))]);
        layout();
        keyer1 = makeKeyer(document.getElementById("key1"), images.p1, images.p1);
        keyer2 = makeKeyer(document.getElementById("key2"), images.p2, images.p2);
        document.body.classList.add("ready");
        initialHeadlineReveal();
        revealSection(0);
        const failsafe = window.setTimeout(() => {
          document.body.classList.add("ready");
          document.querySelectorAll(".char").forEach((char) => char.classList.add("is-visible"));
        }, 3500);
        window.addEventListener("pagehide", () => window.clearTimeout(failsafe), { once: true });
        window.requestAnimationFrame(render);
      }

      window.addEventListener("resize", () => {
        window.clearTimeout(resizeTimer);
        resizeTimer = window.setTimeout(layout, 60);
      });

      start().catch((error) => {
        console.error("Cave Ostara could not initialize:", error);
      });
    })();