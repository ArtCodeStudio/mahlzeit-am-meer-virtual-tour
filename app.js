// Marzipano viewer for the Mahlzeit am Meer virtual tour.
// Scene data is generated from the original krpano XML (see tools/).
(function () {
  'use strict';

  var DEG = Math.PI / 180;
  var data = window.tourData;
  var params = new URLSearchParams(window.location.search);
  var viewer, autorotate, items, byId, current, autorotating;

  var pano = document.getElementById('pano');
  var loading = document.getElementById('loading');
  var sceneSelect = document.getElementById('sceneSelect');
  var sceneTitle = document.getElementById('sceneTitle');
  var autoButton = document.getElementById('autorotate');
  var fullscreenButton = document.getElementById('fullscreen');

  function number(value, fallback) {
    var parsed = Number.parseFloat(value);
    return value != null && Number.isFinite(parsed) ? parsed : fallback;
  }

  // krpano's MFOV describes the larger of the horizontal and vertical FOV.
  function verticalFov(hfovDegrees) {
    var width = pano.clientWidth || 1440;
    var height = pano.clientHeight || 900;
    if (height > width) return hfovDegrees * DEG;
    return 2 * Math.atan(Math.tan(hfovDegrees * DEG / 2) * height / width);
  }

  function viewParameters(view, preferred) {
    return {
      yaw: number(preferred.yaw, view.yaw) * DEG,
      pitch: number(preferred.pitch, view.pitch) * DEG,
      fov: verticalFov(number(preferred.hfov, view.hfov)),
    };
  }

  function tileUrl(scene, tile) {
    var level = scene.levels[tile.z];
    if (!level) return '';
    return scene.tileTemplates[level.krpanoLevel]
      .replaceAll('{level}', level.krpanoLevel)
      .replaceAll('{face}', tile.face)
      // krpano counts rows (%v) and columns (%h) from 1; Marzipano from 0.
      .replaceAll('{row}', String(tile.y + 1))
      .replaceAll('{col}', String(tile.x + 1));
  }

  function makeHotspot(link, target) {
    var element = document.createElement('button');
    element.type = 'button';
    element.className = 'hotspot';
    element.setAttribute('aria-label', 'Zum Raum ' + target.name + ' wechseln');

    var label = document.createElement('span');
    label.className = 'hotspot-label';
    label.textContent = target.name;
    element.appendChild(label);

    element.addEventListener('click', function () {
      switchScene(link.target, {
        yaw: link.targetYaw != null ? link.targetYaw : target.initialView.yaw,
        pitch: link.targetPitch != null ? link.targetPitch : target.initialView.pitch,
        hfov: target.initialView.hfov,
      });
    });

    // Let the hotspot react to taps without dragging the panorama underneath it.
    ['touchstart', 'touchmove', 'touchend', 'mousedown', 'wheel'].forEach(function (type) {
      element.addEventListener(type, function (event) { event.stopPropagation(); });
    });
    return element;
  }

  function buildScenes() {
    return data.scenes.map(function (sceneData) {
      var source = new Marzipano.ImageUrlSource(function (tile) {
        return { url: tileUrl(sceneData, tile) };
      }, { concurrency: 8 });

      var geometry = new Marzipano.CubeGeometry(sceneData.levels.map(function (level) {
        return { size: level.size, tileSize: level.tileSize };
      }));

      var maxHfov = number(sceneData.initialView.hfovMax, 140) * DEG;
      var maxVfov = 120 * DEG;
      var limiter = Marzipano.RectilinearView.limit.traditional(
        sceneData.levels[sceneData.levels.length - 1].size,
        maxVfov,
        maxHfov
      );
      var view = new Marzipano.RectilinearView(
        viewParameters(sceneData.initialView, sceneData.initialView), limiter
      );

      var scene = viewer.createScene({
        source: source,
        geometry: geometry,
        view: view,
        pinFirstLevel: true,
      });

      return { data: sceneData, scene: scene, view: view };
    });
  }

  function switchScene(id, preferred) {
    var item = byId.get(id);
    if (!item) return;
    var view = preferred || item.data.initialView;
    item.view.setParameters(viewParameters(view, view));
    item.scene.switchTo({}, function () {
      loading.classList.add('hidden');
    });
    current = item;
    sceneTitle.textContent = 'Raum ' + item.data.name;
    sceneSelect.value = item.data.id;
  }

  function stepScene(offset) {
    var index = items.indexOf(current);
    switchScene(items[(index + offset + items.length) % items.length].data.id);
  }

  function setAutorotate(enabled) {
    autorotating = enabled;
    autoButton.setAttribute('aria-pressed', String(enabled));
    autoButton.textContent = enabled ? 'Drehung pausieren' : 'Drehung starten';
    if (enabled) {
      viewer.startMovement(autorotate);
      viewer.setIdleMovement(2500, autorotate);
    } else {
      viewer.stopMovement();
      viewer.setIdleMovement(Infinity);
    }
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen().catch(function () {});
    } else if (document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(function () {});
    }
  }

  function requestedScene() {
    var requested = params.get('startscene');
    if (!requested) return data.defaultScene;
    if (byId.has(requested)) return requested;
    var plain = requested.replace(/^scene_/, '');
    var match = data.scenes.find(function (scene) {
      return scene.name === plain || scene.id === 'scene_' + plain;
    });
    return match ? match.id : data.defaultScene;
  }

  function init() {
    viewer = new Marzipano.Viewer(pano, {
      stage: { preloadImage: true, preserveDrawingBuffer: true },
    });
    viewer.updateSize();
    autorotate = Marzipano.autorotate({ yawSpeed: 0.04, targetPitch: 0 });
    items = buildScenes();
    byId = new Map(items.map(function (item) { return [item.data.id, item]; }));

    items.forEach(function (item) {
      var option = document.createElement('option');
      option.value = item.data.id;
      option.textContent = item.data.name;
      sceneSelect.appendChild(option);
      item.data.linkHotspots.forEach(function (link) {
        var target = byId.get(link.target);
        if (!target) return;
        item.scene.hotspotContainer().createHotspot(
          makeHotspot(link, target),
          { yaw: link.yaw * DEG, pitch: link.pitch * DEG }
        );
      });
    });

    sceneSelect.addEventListener('change', function () { switchScene(sceneSelect.value); });
    document.getElementById('prevScene').addEventListener('click', function () { stepScene(-1); });
    document.getElementById('nextScene').addEventListener('click', function () { stepScene(1); });
    document.getElementById('zoomIn').addEventListener('click', function () {
      current.view.setFov(current.view.fov() * 0.75);
    });
    document.getElementById('zoomOut').addEventListener('click', function () {
      current.view.setFov(current.view.fov() / 0.75);
    });
    autoButton.addEventListener('click', function () { setAutorotate(!autorotating); });
    fullscreenButton.addEventListener('click', toggleFullscreen);
    document.addEventListener('fullscreenchange', function () {
      fullscreenButton.textContent = document.fullscreenElement ? 'Vollbild beenden' : 'Vollbild';
    });

    window.addEventListener('resize', function () { viewer.updateSize(); });

    var initial = requestedScene();
    var item = byId.get(initial);
    var overrides = {
      yaw: number(params.get('yaw'), null),
      pitch: number(params.get('pitch'), null),
      hfov: number(params.get('hfov'), null),
    };
    switchScene(initial, Object.values(overrides).every(function (value) { return value == null; })
      ? null : {
          yaw: overrides.yaw == null ? item.data.initialView.yaw : overrides.yaw,
          pitch: overrides.pitch == null ? item.data.initialView.pitch : overrides.pitch,
          hfov: overrides.hfov == null ? item.data.initialView.hfov : overrides.hfov,
        });

    // Test/debugging hook: deterministic screenshots without mouse gestures.
    window.tour = {
      viewer: viewer,
      switchScene: switchScene,
      setAutorotate: setAutorotate,
      setView: function (yawDegrees, pitchDegrees, hfovDegrees) {
        var v = current.view.parameters();
        current.view.setParameters({
          yaw: number(yawDegrees, v.yaw / DEG) * DEG,
          pitch: number(pitchDegrees, v.pitch / DEG) * DEG,
          fov: hfovDegrees == null ? v.fov : verticalFov(number(hfovDegrees, 120)),
        });
      },
      state: function () {
        return {
          scene: current.data.id,
          view: current.view.parameters(),
          stage: viewer.stage().size(),
          dpr: window.devicePixelRatio,
        };
      }
    };

    setAutorotate(data.settings.autorotateEnabled && params.get('autorotate') !== '0');

    if (params.get('capture') === '1') {
      var capture = function () {
        var canvas = pano.querySelector('canvas');
        if (!canvas) return;
        try {
          var url = canvas.toDataURL('image/png');
          var img = document.getElementById('captureImage');
          if (!img) {
            img = document.createElement('img');
            img.id = 'captureImage';
            img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:fill;z-index:5;pointer-events:none';
            document.body.appendChild(img);
          }
          img.src = url;
          document.documentElement.dataset.capture = 'ready';
        } catch (e) {
          document.documentElement.dataset.capture = 'error:' + e;
        }
      };
      [1500, 2500, 4000, 6000].forEach(function (ms) { setTimeout(capture, ms); });
      viewer.addEventListener && viewer.addEventListener('renderComplete', capture);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
