import * as THREE from 'three';
import type { BallState, CameraMode, PaddleState, PlayerRole, ScoreState, Vec3 } from '../types/game';
import {
  BALL_RADIUS,
  HALF_LENGTH,
  HALF_WIDTH,
  NET_HALF_WIDTH,
  NET_HEIGHT,
  NET_TOP_Y,
  TABLE_LENGTH,
  TABLE_THICKNESS,
  TABLE_WIDTH,
  TABLE_Y,
} from './constants';

export class ArenaScene {
  private container: HTMLElement;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private renderer: THREE.WebGLRenderer;

  private ballMesh: THREE.Mesh;
  private ballShadow: THREE.Mesh;
  private trailMeshes: THREE.Mesh[] = [];
  private trailHistory: Vec3[] = [];

  private hostPaddleGroup: THREE.Group;
  private guestPaddleGroup: THREE.Group;

  private scoreboardCanvas: HTMLCanvasElement;
  private scoreboardCtx: CanvasRenderingContext2D;
  private scoreboardTexture: THREE.CanvasTexture;

  private particlePoints: THREE.Points;
  private particleVelocities: Float32Array;
  private particleLife = 0;

  private localRole: PlayerRole = 'host';
  private cameraMode: CameraMode = 'classic';
  private resizeObserver: ResizeObserver;

  constructor(container: HTMLElement) {
    this.container = container;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070a18);
    this.scene.fog = new THREE.Fog(0x070a18, 7, 18);

    const w = container.clientWidth || 800;
    const h = container.clientHeight || 600;
    this.camera = new THREE.PerspectiveCamera(48, w / h, 0.1, 40);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    container.appendChild(this.renderer.domElement);

    this.setupLights();
    this.buildArenaFloorAndWalls();
    this.buildTableAndNet();

    this.hostPaddleGroup = this.createPaddleMesh(0xdc2626, 0x111827);
    this.guestPaddleGroup = this.createPaddleMesh(0x111827, 0xdc2626);
    this.scene.add(this.hostPaddleGroup);
    this.scene.add(this.guestPaddleGroup);

    // ITTF 40mm orange tournament ball
    const ballGeo = new THREE.SphereGeometry(BALL_RADIUS * 1.15, 20, 16);
    const ballMat = new THREE.MeshStandardMaterial({
      color: 0xff8c1a,
      emissive: 0x552200,
      emissiveIntensity: 0.45,
      roughness: 0.35,
    });
    this.ballMesh = new THREE.Mesh(ballGeo, ballMat);
    this.ballMesh.castShadow = true;
    this.scene.add(this.ballMesh);

    // Ball shadow indicator on table/floor
    const shadowGeo = new THREE.CircleGeometry(BALL_RADIUS * 1.45, 16);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      color: 0x000000,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
    });
    this.ballShadow = new THREE.Mesh(shadowGeo, shadowMat);
    this.scene.add(this.ballShadow);

    // Retro ball trail
    for (let i = 0; i < 8; i++) {
      const tGeo = new THREE.SphereGeometry(BALL_RADIUS * (1 - i * 0.09), 8, 8);
      const tMat = new THREE.MeshBasicMaterial({
        color: 0xffae42,
        transparent: true,
        opacity: 0.28 * (1 - i / 8),
      });
      const tMesh = new THREE.Mesh(tGeo, tMat);
      tMesh.visible = false;
      this.trailMeshes.push(tMesh);
      this.scene.add(tMesh);
    }

    // 3D Retro LED Scoreboard (visible from both sides)
    this.scoreboardCanvas = document.createElement('canvas');
    this.scoreboardCanvas.width = 512;
    this.scoreboardCanvas.height = 256;
    this.scoreboardCtx = this.scoreboardCanvas.getContext('2d')!;
    this.scoreboardTexture = new THREE.CanvasTexture(this.scoreboardCanvas);
    this.scoreboardTexture.magFilter = THREE.NearestFilter;
    this.build3DScoreboards();

    // Hit / point burst particles
    const pCount = 24;
    const pGeo = new THREE.BufferGeometry();
    const pPositions = new Float32Array(pCount * 3);
    this.particleVelocities = new Float32Array(pCount * 3);
    pGeo.setAttribute('position', new THREE.BufferAttribute(pPositions, 3));
    const pMat = new THREE.PointsMaterial({
      color: 0x00ffcc,
      size: 0.045,
      transparent: true,
      opacity: 0,
    });
    this.particlePoints = new THREE.Points(pGeo, pMat);
    this.scene.add(this.particlePoints);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);
    this.updateCamera(0, 0);
  }

  private setupLights(): void {
    const ambient = new THREE.AmbientLight(0xb8c7ff, 0.72);
    this.scene.add(ambient);

    const overhead = new THREE.DirectionalLight(0xffffff, 1.35);
    overhead.position.set(1.8, 4.6, 2.2);
    overhead.castShadow = true;
    overhead.shadow.mapSize.width = 1024;
    overhead.shadow.mapSize.height = 1024;
    overhead.shadow.camera.near = 0.5;
    overhead.shadow.camera.far = 12;
    overhead.shadow.camera.left = -2.5;
    overhead.shadow.camera.right = 2.5;
    overhead.shadow.camera.top = 2.5;
    overhead.shadow.camera.bottom = -2.5;
    this.scene.add(overhead);

    // 90s Arcade neon rim lights
    const cyanLight = new THREE.PointLight(0x00f0ff, 2.5, 9);
    cyanLight.position.set(-2.6, 2.1, 0);
    this.scene.add(cyanLight);

    const magentaLight = new THREE.PointLight(0xff2bd6, 2.2, 9);
    magentaLight.position.set(2.6, 2.1, 0);
    this.scene.add(magentaLight);
  }

  private buildArenaFloorAndWalls(): void {
    // Procedural 90s retro grid floor
    const gridCanvas = document.createElement('canvas');
    gridCanvas.width = 256;
    gridCanvas.height = 256;
    const gCtx = gridCanvas.getContext('2d')!;
    gCtx.fillStyle = '#090e21';
    gCtx.fillRect(0, 0, 256, 256);
    gCtx.strokeStyle = 'rgba(0, 240, 255, 0.22)';
    gCtx.lineWidth = 2;
    gCtx.strokeRect(0, 0, 256, 256);
    gCtx.strokeStyle = 'rgba(255, 43, 214, 0.08)';
    gCtx.lineWidth = 1;
    for (let i = 64; i < 256; i += 64) {
      gCtx.beginPath();
      gCtx.moveTo(i, 0);
      gCtx.lineTo(i, 256);
      gCtx.moveTo(0, i);
      gCtx.lineTo(256, i);
      gCtx.stroke();
    }

    const floorTex = new THREE.CanvasTexture(gridCanvas);
    floorTex.wrapS = THREE.RepeatWrapping;
    floorTex.wrapT = THREE.RepeatWrapping;
    floorTex.repeat.set(16, 16);

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.MeshStandardMaterial({ map: floorTex, roughness: 0.85 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Tournament court mat (90s red-burgundy / dark synth court)
    const mat = new THREE.Mesh(
      new THREE.PlaneGeometry(4.2, 6.2),
      new THREE.MeshStandardMaterial({ color: 0x1e1338, roughness: 0.9 })
    );
    mat.rotation.x = -Math.PI / 2;
    mat.position.y = 0.002;
    mat.receiveShadow = true;
    this.scene.add(mat);

    const matBorder = new THREE.Mesh(
      new THREE.RingGeometry(0.1, 0.11, 4),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    this.scene.add(matBorder);

    // 90s Arcade Barrier Boards around the court
    const bannerTex = this.createBannerTexture("PING PONG '94  //  ITTF P2P ARENA");
    const bannerMat = new THREE.MeshStandardMaterial({ map: bannerTex, roughness: 0.6 });
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x16213e, roughness: 0.7 });

    const sidePositions = [
      { x: 0, z: -3.3, ry: 0, w: 4.6 },
      { x: 0, z: 3.3, ry: Math.PI, w: 4.6 },
      { x: -2.4, z: 0, ry: Math.PI / 2, w: 6.4 },
      { x: 2.4, z: 0, ry: -Math.PI / 2, w: 6.4 },
    ];

    for (const b of sidePositions) {
      const board = new THREE.Mesh(new THREE.BoxGeometry(b.w, 0.52, 0.06), [
        frameMat,
        frameMat,
        frameMat,
        frameMat,
        bannerMat,
        bannerMat,
      ]);
      board.position.set(b.x, 0.26, b.z);
      board.rotation.y = b.ry;
      this.scene.add(board);
    }
  }

  private createBannerTexture(label: string): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = 128;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.fillStyle = '#00f0ff';
    ctx.fillRect(0, 0, c.width, 8);
    ctx.fillStyle = '#ff2bd6';
    ctx.fillRect(0, c.height - 8, c.width, 8);
    ctx.font = 'bold 34px "Courier New", monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, c.width / 2, c.height / 2);
    const tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    return tex;
  }

  private buildTableAndNet(): void {
    // Classic 90s tournament blue-teal table surface
    const tableGroup = new THREE.Group();

    const topGeo = new THREE.BoxGeometry(TABLE_WIDTH, TABLE_THICKNESS, TABLE_LENGTH);
    const topMat = new THREE.MeshStandardMaterial({
      color: 0x0b4f75,
      roughness: 0.42,
      metalness: 0.08,
    });
    const topMesh = new THREE.Mesh(topGeo, topMat);
    topMesh.position.y = TABLE_Y - TABLE_THICKNESS / 2;
    topMesh.receiveShadow = true;
    topMesh.castShadow = true;
    tableGroup.add(topMesh);

    // Crisp ITTF white table markings
    const lineMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc });
    const lineY = TABLE_Y + 0.0012;
    const lineW = 0.02;

    const addLine = (w: number, d: number, x: number, z: number) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), lineMat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, lineY, z);
      tableGroup.add(m);
    };

    // Sidelines, endlines, center line
    addLine(lineW, TABLE_LENGTH, -HALF_WIDTH + lineW / 2, 0);
    addLine(lineW, TABLE_LENGTH, HALF_WIDTH - lineW / 2, 0);
    addLine(TABLE_WIDTH, lineW, 0, -HALF_LENGTH + lineW / 2);
    addLine(TABLE_WIDTH, lineW, 0, HALF_LENGTH - lineW / 2);
    addLine(0.008, TABLE_LENGTH, 0, 0);

    // Table legs & chassis
    const legMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, metalness: 0.5, roughness: 0.4 });
    const legGeo = new THREE.BoxGeometry(0.055, TABLE_Y - TABLE_THICKNESS, 0.055);
    const legOffsets = [
      [-HALF_WIDTH + 0.14, -HALF_LENGTH + 0.25],
      [HALF_WIDTH - 0.14, -HALF_LENGTH + 0.25],
      [-HALF_WIDTH + 0.14, HALF_LENGTH - 0.25],
      [HALF_WIDTH - 0.14, HALF_LENGTH - 0.25],
    ];
    for (const [lx, lz] of legOffsets) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(lx, (TABLE_Y - TABLE_THICKNESS) / 2, lz);
      leg.castShadow = true;
      tableGroup.add(leg);
    }

    // Net posts
    const postMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.7, roughness: 0.3 });
    const postGeo = new THREE.CylinderGeometry(0.012, 0.012, NET_HEIGHT + 0.02, 10);
    for (const sideX of [-NET_HALF_WIDTH, NET_HALF_WIDTH]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(sideX, TABLE_Y + (NET_HEIGHT + 0.02) / 2, 0);
      tableGroup.add(post);
    }

    // Net mesh texture
    const netCanvas = document.createElement('canvas');
    netCanvas.width = 64;
    netCanvas.height = 32;
    const nCtx = netCanvas.getContext('2d')!;
    nCtx.clearRect(0, 0, 64, 32);
    nCtx.strokeStyle = 'rgba(226, 232, 240, 0.65)';
    nCtx.lineWidth = 2;
    for (let x = 0; x < 64; x += 8) {
      nCtx.beginPath();
      nCtx.moveTo(x, 0);
      nCtx.lineTo(x, 32);
      nCtx.stroke();
    }
    for (let y = 0; y < 32; y += 8) {
      nCtx.beginPath();
      nCtx.moveTo(0, y);
      nCtx.lineTo(64, y);
      nCtx.stroke();
    }
    const netTex = new THREE.CanvasTexture(netCanvas);
    netTex.wrapS = THREE.RepeatWrapping;
    netTex.wrapT = THREE.RepeatWrapping;
    netTex.repeat.set(22, 3);

    const netMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(NET_HALF_WIDTH * 2, NET_HEIGHT),
      new THREE.MeshBasicMaterial({
        map: netTex,
        transparent: true,
        side: THREE.DoubleSide,
      })
    );
    netMesh.position.set(0, TABLE_Y + NET_HEIGHT / 2, 0);
    tableGroup.add(netMesh);

    // White top tape of the net
    const tapeMesh = new THREE.Mesh(
      new THREE.BoxGeometry(NET_HALF_WIDTH * 2, 0.016, 0.008),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    tapeMesh.position.set(0, NET_TOP_Y - 0.004, 0);
    tableGroup.add(tapeMesh);

    this.scene.add(tableGroup);
  }

  private createPaddleMesh(frontColor: number, backColor: number): THREE.Group {
    const group = new THREE.Group();

    const bladeGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.011, 24);
    bladeGeo.rotateX(Math.PI / 2);

    const woodMat = new THREE.MeshStandardMaterial({ color: 0xd9a066, roughness: 0.6 });
    const frontMat = new THREE.MeshStandardMaterial({ color: frontColor, roughness: 0.45 });
    const backMat = new THREE.MeshStandardMaterial({ color: backColor, roughness: 0.45 });

    const blade = new THREE.Mesh(bladeGeo, [woodMat, frontMat, backMat]);
    blade.castShadow = true;
    group.add(blade);

    // Classic wooden handle
    const handleGeo = new THREE.CylinderGeometry(0.015, 0.019, 0.1, 12);
    const handle = new THREE.Mesh(handleGeo, woodMat);
    handle.position.set(0, -0.115, 0);
    handle.castShadow = true;
    group.add(handle);

    return group;
  }

  private build3DScoreboards(): void {
    // Double-sided 3D retro LED scoreboard beside the table so BOTH Host (+Z) and Guest (-Z) see it!
    const standGroup = new THREE.Group();
    standGroup.position.set(-1.38, 0, 0);

    const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, metalness: 0.6, roughness: 0.4 });
    const pole = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.35, 0.08), poleMat);
    pole.position.y = 0.675;
    standGroup.add(pole);

    const housingMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.5 });
    const housing = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.52, 0.14), housingMat);
    housing.position.y = 1.42;
    housing.rotation.y = Math.PI * 0.16;
    standGroup.add(housing);

    const screenMat = new THREE.MeshBasicMaterial({ map: this.scoreboardTexture });
    const frontScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.44), screenMat);
    frontScreen.position.set(0, 0, 0.072);
    housing.add(frontScreen);

    const backScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.88, 0.44), screenMat);
    backScreen.position.set(0, 0, -0.072);
    backScreen.rotation.y = Math.PI;
    housing.add(backScreen);

    this.scene.add(standGroup);
  }

  updateScoreboardTexture(
    score: ScoreState,
    hostLabel: string,
    guestLabel: string
  ): void {
    const ctx = this.scoreboardCtx;
    ctx.fillStyle = '#050814';
    ctx.fillRect(0, 0, 512, 256);

    // 90s CRT bezel lines
    ctx.strokeStyle = '#00f0ff';
    ctx.lineWidth = 6;
    ctx.strokeRect(6, 6, 500, 244);

    ctx.fillStyle = '#00f0ff';
    ctx.font = 'bold 22px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`SET ${score.currentSet}  //  BO${score.bestOf}`, 256, 36);

    // Player headers
    ctx.font = 'bold 24px "Courier New", monospace';
    ctx.fillStyle = '#ff4d6d';
    ctx.textAlign = 'left';
    ctx.fillText(hostLabel.slice(0, 10).toUpperCase(), 28, 78);

    ctx.fillStyle = '#38bdf8';
    ctx.textAlign = 'right';
    ctx.fillText(guestLabel.slice(0, 10).toUpperCase(), 484, 78);

    // Serve dots
    if (score.server === 'host') {
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(215, 70, 9, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(297, 70, 9, 0, Math.PI * 2);
      ctx.fill();
    }

    // Giant LED points
    ctx.font = 'bold 92px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#39ff14';
    ctx.fillText(String(score.hostPoints).padStart(2, '0'), 128, 178);
    ctx.fillText(String(score.guestPoints).padStart(2, '0'), 384, 178);

    ctx.fillStyle = '#facc15';
    ctx.font = 'bold 54px "Courier New", monospace';
    ctx.fillText(':', 256, 166);

    // Sets bar
    ctx.fillStyle = '#ff2bd6';
    ctx.font = 'bold 24px "Courier New", monospace';
    ctx.fillText(`SETS  ${score.hostSets} - ${score.guestSets}`, 256, 228);

    this.scoreboardTexture.needsUpdate = true;
  }

  setLocalRole(role: PlayerRole): void {
    this.localRole = role;
    // Slight transparency on local paddle so it doesn't obscure the ball right in front of camera
    this.updateCamera(0, 0);
  }

  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.updateCamera(0, 0);
  }

  updateCamera(mouseNormX: number, mouseNormY: number): void {
    const side = this.localRole === 'host' ? 1 : -1;
    const parallaxX = mouseNormX * 0.18 * side;
    const parallaxY = -mouseNormY * 0.08;

    if (this.cameraMode === 'classic') {
      this.camera.position.set(parallaxX, 1.48 + parallaxY, side * 2.52);
      this.camera.lookAt(0, TABLE_Y + 0.1, -side * 0.35);
    } else if (this.cameraMode === 'arcade') {
      this.camera.position.set(parallaxX * 1.2, 1.88 + parallaxY, side * 2.82);
      this.camera.lookAt(0, TABLE_Y + 0.05, 0);
    } else {
      // Broadcast 3/4 view
      this.camera.position.set(side * 1.85 + parallaxX, 1.66 + parallaxY, side * 2.25);
      this.camera.lookAt(0, TABLE_Y + 0.08, 0);
    }
  }

  triggerHitSpark(pos: Vec3, color = 0x00ffcc): void {
    const positions = this.particlePoints.geometry.getAttribute('position') as THREE.BufferAttribute;
    const count = positions.count;
    for (let i = 0; i < count; i++) {
      positions.setXYZ(i, pos.x, pos.y, pos.z);
      this.particleVelocities[i * 3] = (Math.random() - 0.5) * 2.4;
      this.particleVelocities[i * 3 + 1] = Math.random() * 1.8;
      this.particleVelocities[i * 3 + 2] = (Math.random() - 0.5) * 2.4;
    }
    positions.needsUpdate = true;
    (this.particlePoints.material as THREE.PointsMaterial).color.setHex(color);
    this.particleLife = 0.35;
  }

  renderFrame(ball: BallState, hostPaddle: PaddleState, guestPaddle: PaddleState, dt: number): void {
    // Update ball
    this.ballMesh.position.set(ball.pos.x, ball.pos.y, ball.pos.z);

    // Ball shadow projected directly below ball onto table or floor
    const overTable =
      Math.abs(ball.pos.x) <= HALF_WIDTH && Math.abs(ball.pos.z) <= HALF_LENGTH && ball.pos.y >= TABLE_Y;
    const shadowY = overTable ? TABLE_Y + 0.0025 : 0.004;
    const heightAbove = Math.max(0, ball.pos.y - shadowY);
    const shadowScale = Math.max(0.35, 1 - heightAbove * 0.45);
    this.ballShadow.position.set(ball.pos.x, shadowY, ball.pos.z);
    this.ballShadow.scale.set(shadowScale, 1, shadowScale);
    (this.ballShadow.material as THREE.MeshBasicMaterial).opacity = Math.max(0.12, 0.5 - heightAbove * 0.25);

    // Update trail
    this.trailHistory.unshift({ ...ball.pos });
    if (this.trailHistory.length > this.trailMeshes.length) {
      this.trailHistory.pop();
    }
    const speed = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
    for (let i = 0; i < this.trailMeshes.length; i++) {
      const m = this.trailMeshes[i];
      const pt = this.trailHistory[i];
      if (pt && speed > 1.2) {
        m.visible = true;
        m.position.set(pt.x, pt.y, pt.z);
      } else {
        m.visible = false;
      }
    }

    // Update paddles
    this.hostPaddleGroup.position.set(hostPaddle.x, hostPaddle.y, hostPaddle.z);
    this.hostPaddleGroup.rotation.set(hostPaddle.rotX, 0, hostPaddle.rotZ);

    this.guestPaddleGroup.position.set(guestPaddle.x, guestPaddle.y, guestPaddle.z);
    this.guestPaddleGroup.rotation.set(guestPaddle.rotX, Math.PI, guestPaddle.rotZ);

    // Update spark particles
    if (this.particleLife > 0) {
      this.particleLife = Math.max(0, this.particleLife - dt);
      const positions = this.particlePoints.geometry.getAttribute('position') as THREE.BufferAttribute;
      for (let i = 0; i < positions.count; i++) {
        positions.setXYZ(
          i,
          positions.getX(i) + this.particleVelocities[i * 3] * dt,
          positions.getY(i) + this.particleVelocities[i * 3 + 1] * dt,
          positions.getZ(i) + this.particleVelocities[i * 3 + 2] * dt
        );
      }
      positions.needsUpdate = true;
      (this.particlePoints.material as THREE.PointsMaterial).opacity = this.particleLife / 0.35;
    } else {
      (this.particlePoints.material as THREE.PointsMaterial).opacity = 0;
    }

    this.renderer.render(this.scene, this.camera);
  }

  getDomElement(): HTMLCanvasElement {
    return this.renderer.domElement;
  }

  private handleResize(): void {
    const w = this.container.clientWidth || 800;
    const h = this.container.clientHeight || 600;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  dispose(): void {
    this.resizeObserver.disconnect();
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
