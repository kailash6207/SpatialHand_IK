import React, { useState, useEffect, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, Sphere, Line, Grid } from '@react-three/drei';
import Webcam from 'react-webcam';

// --- CUSTOM 3D CAMERA CONTROLLER ---
function SceneControls({ gestureRef }) {
  const { camera } = useThree();
  const orbitRef = useRef();

  useFrame(() => {
    if (!gestureRef.current || !gestureRef.current.isActive) return;
    const { mode, handX, handY, pinchDist } = gestureRef.current;

    if (mode === 'rotate' && orbitRef.current) {
      orbitRef.current.setAzimuthalAngle((0.5 - handX) * Math.PI * 4);
      orbitRef.current.setPolarAngle(handY * Math.PI);
    } else if (mode === 'zoom') {
      camera.zoom = Math.max(0.5, pinchDist * 15);
      camera.updateProjectionMatrix();
    }
  });

  return <OrbitControls ref={orbitRef} makeDefault />;
}

function App() {
  const [joints, setJoints] = useState([
    { theta: 0, d: 5, a: 0, alpha: 90 },
    { theta: 45, d: 0, a: 5, alpha: 0 },
    { theta: -45, d: 0, a: 5, alpha: 0 }
  ]);
  const [points, setPoints] = useState([]);
  const [pathHistory, setPathHistory] = useState([]);
  
  // App States
  const [webcamEnabled, setWebcamEnabled] = useState(false);
  const [ikTarget, setIkTarget] = useState({ x: 5, y: 5, z: 5 });
  const [activeMode, setActiveMode] = useState("Standby"); 
  
  // Memory References
  const webcamRef = useRef(null);
  const cameraRef = useRef(null);
  const lastFetchTime = useRef(0); 
  const smoothTarget = useRef({ x: 5, y: 5, z: 5 });
  const gestureRef = useRef({ isActive: false, mode: 'robot', handX: 0, handY: 0, pinchDist: 0 });

  // Hook 1: Core Forward Kinematics Loop
  useEffect(() => {
    fetch("http://127.0.0.1:8000/calculate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(joints)
    })
    .then(res => res.json())
    .then(data => {
      if (data && data.all_joints) {
        setPoints(data.all_joints);
        const endPoint = data.all_joints[data.all_joints.length - 1];
        if (endPoint) {
          setPathHistory(prev => [...prev, [endPoint.x, endPoint.y, endPoint.z]].slice(-40));
        }
      }
    })
    .catch(err => console.error("API Connection error", err));
  }, [joints]);

  // Hook 2: Google MediaPipe Gesture Recognition
  useEffect(() => {
    if (!webcamEnabled) {
      if (cameraRef.current) cameraRef.current.stop();
      gestureRef.current.isActive = false;
      setActiveMode("Standby");
      return;
    }

    const Hands = window.Hands;
    const Camera = window.Camera;

    const hands = new Hands({
      locateFile: (file) => `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`
    });

    hands.setOptions({ maxNumHands: 1, modelComplexity: 1, minDetectionConfidence: 0.5, minTrackingConfidence: 0.5 });

    hands.onResults((results) => {
      if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
        const hand = results.multiHandLandmarks[0];
        const thumb = hand[4];
        const index = hand[8]; 
        
        // Mode Selection Math
        const pinchDist = Math.hypot(thumb.x - index.x, thumb.y - index.y);
        let currentMode = 'robot';
        if (pinchDist < 0.04) currentMode = 'rotate';
        else if (pinchDist < 0.10) currentMode = 'zoom';
        
        setActiveMode(currentMode.toUpperCase());

        // Update Camera Controller Bridge
        gestureRef.current = { isActive: true, mode: currentMode, handX: index.x, handY: index.y, pinchDist };

        // Robot Movement Logic (Throttled & Smoothed)
        if (currentMode === 'robot' && (Date.now() - lastFetchTime.current > 50)) {
            lastFetchTime.current = Date.now();
            
            // Raw Camera Data
            const rawX = (0.5 - index.x) * 15;
            const rawZ = (1.0 - index.y) * 12;
            
            // Smooth lerp physics
            const ease = 0.15; 
            smoothTarget.current.x += (rawX - smoothTarget.current.x) * ease;
            smoothTarget.current.z += (rawZ - smoothTarget.current.z) * ease;
    
            setIkTarget({ x: smoothTarget.current.x, y: 5, z: smoothTarget.current.z });
    
            fetch("http://127.0.0.1:8000/calculate_ik", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ x: smoothTarget.current.x, y: 5, z: smoothTarget.current.z })
            })
            .then(res => res.json())
            .then(resData => {
              if (resData.success) {
                setJoints([
                  { theta: resData.angles[0], d: 5, a: 0, alpha: 90 },
                  { theta: resData.angles[1], d: 0, a: 5, alpha: 0 },
                  { theta: resData.angles[2], d: 0, a: 5, alpha: 0 }
                ]);
              }
            });
        }
      }
    });

    if (webcamRef.current && webcamRef.current.video) {
      cameraRef.current = new Camera(webcamRef.current.video, {
        onFrame: async () => { await hands.send({ image: webcamRef.current.video }); },
        width: 320, height: 240
      });
      cameraRef.current.start();
    }

    return () => { if (cameraRef.current) cameraRef.current.stop(); };
  }, [webcamEnabled]);

  const updateJoint = (index, field, value) => {
    const newJoints = [...joints];
    newJoints[index][field] = parseFloat(value);
    setJoints(newJoints);
  };

  const vecPoints = points.map(p => [p.x, p.y, p.z]);
  const endEffector = points.length > 0 ? points[points.length - 1] : { x: 0, y: 0, z: 0 };

  return (
    <div style={{ display: 'flex', height: '100vh', backgroundColor: '#0f172a', color: 'white', fontFamily: 'sans-serif', width: '100vw' }}>
      
      {/* LEFT CONTROL PANEL */}
      <div style={{ width: '350px', padding: '20px', background: '#1e293b', borderRight: '1px solid #334155', display: 'flex', flexDirection: 'column' }}>
        <h2 style={{ color: '#38bdf8', marginTop: 0, marginBottom: '5px' }}>🦾 </h2>
        <p style={{ fontSize: '13px', color: '#94a3b8', marginBottom: '20px' }}>Gesture-Controlled 3D Workspace</p>
        
        {/* WEBCAM & MODE TRACKER */}
        <div style={{ marginBottom: '20px', padding: '15px', background: '#0f172a', borderRadius: '8px', border: '1px solid #334155' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '15px' }}>
            <h4 style={{ margin: 0, color: '#a855f7' }}>🎥 AI Sensor</h4>
            <span style={{ 
              padding: '4px 8px', borderRadius: '4px', fontSize: '12px', fontWeight: 'bold',
              background: activeMode === 'ROBOT' ? '#3b82f6' : activeMode === 'ROTATE' ? '#f59e0b' : activeMode === 'ZOOM' ? '#10b981' : '#475569' 
            }}>
              {activeMode} MODE
            </span>
          </div>

          <button 
            onClick={() => setWebcamEnabled(!webcamEnabled)}
            style={{ width: '100%', padding: '10px', borderRadius: '6px', border: 'none', background: webcamEnabled ? '#ef4444' : '#22c55e', color: 'white', fontWeight: 'bold', cursor: 'pointer' }}
          >
            {webcamEnabled ? "Disable AI Sensors" : "Enable Gesture Control"}
          </button>
          
          {webcamEnabled && (
            <div style={{ marginTop: '15px', borderRadius: '6px', overflow: 'hidden', border: '2px solid #a855f7', height: '160px' }}>
              <Webcam ref={webcamRef} screenshotFormat="image/jpeg" style={{ width: '100%', height: '100%', objectFit: 'cover', transform: 'scaleX(-1)' }} />
            </div>
          )}
        </div>

        {/* TELEMETRY */}
        <div style={{ padding: '15px', background: 'rgba(56, 189, 248, 0.1)', borderRadius: '8px', border: '1px solid #38bdf8', marginBottom: '15px' }}>
          <h4 style={{ margin: '0 0 10px 0', color: '#38bdf8' }}>📍 End Effector Target</h4>
          <div style={{ fontFamily: 'monospace', fontSize: '16px' }}>
            <span style={{ color: '#ef4444' }}>X: {endEffector.x.toFixed(1)} </span> |  
            <span style={{ color: '#22c55e' }}> Y: {endEffector.y.toFixed(1)} </span> |  
            <span style={{ color: '#3b82f6' }}> Z: {endEffector.z.toFixed(1)}</span>
          </div>
        </div>

        {/* MANUAL OVERRIDE */}
        {!webcamEnabled && joints.map((joint, i) => (
          <div key={i} style={{ marginBottom: '10px', padding: '12px', background: '#0f172a', borderRadius: '8px', border: '1px solid #334155' }}>
            <h5 style={{ margin: '0 0 5px 0', color: '#cbd5e1' }}>Joint {i + 1} Override</h5>
            <label style={{ fontSize: '11px', display: 'block', color: '#94a3b8' }}>θ Angle: {joint.theta.toFixed(0)}°</label>
            <input type="range" min="-180" max="180" value={joint.theta} onChange={(e) => updateJoint(i, 'theta', e.target.value)} style={{ width: '100%' }} />
          </div>
        ))}
      </div>

      {/* RIGHT PANEL: 3D THREE.JS CANVAS */}
      <div style={{ flex: 1, position: 'relative' }}>
        <Canvas camera={{ position: [15, 15, 15], fov: 55 }}>
          <ambientLight intensity={0.7} />
          <directionalLight position={[10, 15, 10]} intensity={1.5} />
          <Grid infiniteGrid fadeDistance={40} sectionColor="#334155" cellColor="#1e293b" />
          
          <SceneControls gestureRef={gestureRef} />

          {pathHistory.length > 1 && <Line points={pathHistory} color="#facc15" lineWidth={3} opacity={0.6} transparent />}
          {vecPoints.length > 0 && <Line points={vecPoints} color="#38bdf8" lineWidth={7} />}
          
          {vecPoints.map((pos, i) => (
            <Sphere key={i} args={[0.6, 24, 24]} position={pos}>
              <meshStandardMaterial color={i === vecPoints.length - 1 ? "#ec4899" : "#f8fafc"} roughness={0.3} />
            </Sphere>
          ))}
          
          {webcamEnabled && activeMode === 'ROBOT' && (
            <Sphere args={[0.3, 16, 16]} position={[ikTarget.x, ikTarget.y, ikTarget.z]}>
              <meshStandardMaterial 
                color={Math.hypot(ikTarget.x, ikTarget.z) > 12 ? "#ef4444" : "#a855f7"} 
                wireframe 
              />
            </Sphere>
          )}
        </Canvas>
      </div>
    </div>
  );
}

export default App;