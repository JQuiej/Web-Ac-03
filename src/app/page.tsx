'use client';

import { useEffect, useRef, useState } from 'react';
// Asegúrate de tener tu archivo CSS (HomePage.module.css) en la misma carpeta ('app/')
import styles from './HomePage.module.css'; 

// --- Configuración ---
const RPI_SERVER_URL = process.env.NEXT_PUBLIC_RPI_SERVER_URL || "https://inherent-rhoda-unsquabbling.ngrok-free.app"; // Fallback URL
// --- CORRECCIÓN: Ajustar escala del radar ---
const MAX_DISPLAY_DISTANCE = 15.0; // Distancia máxima a mostrar en cm (NUEVO VALOR)
// ---------------------------------------------
const ALARM_DISTANCE_THRESHOLD = 10.0; // Umbral de alarma (cm)
// ---------------------

// Interfaz para los datos RECIBIDOS
interface ReceivedSensorData {
  ldr: string;
  distancia: string;
  alarmaActiva: string;      
  alarmaSilenciada: string;  
}

// Interfaz para el estado INTERNO
interface ProcessedSensorData {
  ldr: number;
  distancia: number;
  alarmaActiva: boolean;
  alarmaSilenciada: boolean;
  modo: 'RADAR' | 'MANUAL'; 
}

export default function HomePage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [sensorData, setSensorData] = useState<ProcessedSensorData | null>(null); 
  const [isConnected, setIsConnected] = useState(false);
  const [error, setError] = useState<string>('');
  const [lcdText, setLcdText] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [currentMode, setCurrentMode] = useState<'RADAR' | 'MANUAL'>('RADAR'); 
  const lastDetectionAngle = useRef<number>(0); // Guardará el ángulo de la última detección


  // Ref para almacenar la última distancia válida (fuera del estado para no causar re-renders)
  const lastValidDistance = useRef<number | null>(null);
  // Ref para el ID de la animación (para limpiarla)
  const animationFrameId = useRef<number | null>(null);
   // Ref para el ángulo del barrido (fuera del estado)
  const sweepAngle = useRef(0); 

  // --- Fetch datos del sensor ---
  useEffect(() => {
    // Definir RPI_SERVER_URL localmente para asegurar que no sea undefined
    const effectiveApiUrl = process.env.NEXT_PUBLIC_RPI_SERVER_URL || "https://inherent-rhoda-unsquabbling.ngrok-free.app"; // Usa el fallback

    if (!effectiveApiUrl) {
      setError("Error: URL del servidor no configurada.");
      setIsLoading(false);
      setIsConnected(false);
      console.error("NEXT_PUBLIC_RPI_SERVER_URL no está definida.");
      return;
    }

    let isMounted = true; 

    const fetchData = async () => {
      try {
        const response = await fetch(`${effectiveApiUrl}/data`, {
          headers: { 'ngrok-skip-browser-warning': 'true' } 
        });
        if (!response.ok) throw new Error(`Error HTTP ${response.status}`);
        
        const receivedData: ReceivedSensorData = await response.json();
        
        if (!isMounted) return; 

        // Validar datos recibidos antes de parsear
        const ldrNum = parseInt(receivedData.ldr, 10);
        const distanciaNum = parseFloat(receivedData.distancia);
        
        const processed: ProcessedSensorData = {
          ldr: isNaN(ldrNum) ? 0 : ldrNum, // Valor por defecto si falla el parseo
          distancia: isNaN(distanciaNum) ? -1 : distanciaNum, 
          alarmaActiva: receivedData.alarmaActiva === '1',
          alarmaSilenciada: receivedData.alarmaSilenciada === '1',
          modo: currentMode 
        };

        if (processed.distancia > 0 && processed.distancia <= MAX_DISPLAY_DISTANCE) {
            lastValidDistance.current = processed.distancia;
        }

        setSensorData(processed);
        if (!isConnected) setIsConnected(true); 
        if (error) setError(''); 
        if (isLoading) setIsLoading(false); 

      } catch (err) {
         if (!isMounted) return;
         if (isConnected) setIsConnected(false); 
         const errorMessage = err instanceof Error ? err.message : 'Error de conexión desconocido';
         setError(`Fetch failed: ${errorMessage}`); 
         if (isLoading) setIsLoading(false); 
         console.error("Error fetching data:", err);
      }
    };

    fetchData(); 
    const interval = setInterval(fetchData, 500); 
    
    return () => {
        isMounted = false; 
        clearInterval(interval); 
    };
  // Simplificar dependencias si es posible
  }, [currentMode, isConnected, error, isLoading]); 


  // --- Animación del radar ---
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) {
        console.warn("Canvas ref aún no está disponible.");
        return; 
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) {
        console.error("No se pudo obtener el contexto 2D del canvas.");
        return; 
    }

    let dpr = window.devicePixelRatio || 1;
    let containerRect: DOMRect; // Para el tamaño del contenedor
    const parent = canvas.parentElement;

    function resizeCanvas() {
        dpr = window.devicePixelRatio || 1;
        
        if (!parent) {
             console.warn("El canvas no tiene elemento padre para medir.");
             containerRect = canvas!.getBoundingClientRect();
        } else {
             containerRect = parent.getBoundingClientRect(); 
        }

        const newWidth = Math.max(1, containerRect.width); 
        const newHeight = Math.max(1, containerRect.height);

        if (canvas!.width !== newWidth * dpr || canvas!.height !== newHeight * dpr) { // Check if canvas is not null
            canvas!.width = newWidth * dpr;
            canvas!.height = newHeight * dpr;
            ctx?.resetTransform(); 
            ctx?.scale(dpr, dpr); 
            console.log(`Canvas resized to: ${newWidth}x${newHeight} (DPR: ${dpr})`);
        }
    }

    resizeCanvas(); 
    
    let resizeObserver: ResizeObserver | null = null;
    if (parent) {
        resizeObserver = new ResizeObserver(resizeCanvas);
        resizeObserver.observe(parent);
    }


    const draw = () => {
      if (!ctx) return; 
      
      const currentSensorData = sensorData; 
      const displayDistance = lastValidDistance.current; 

      // Usar dimensiones lógicas actuales
      const effectiveWidth = containerRect?.width ?? 300; 
      const effectiveHeight = containerRect?.height ?? 300;
      const centerX = effectiveWidth / 2;
      const centerY = effectiveHeight / 2;
      const maxRadius = Math.min(centerX, centerY) * 0.85; 

      ctx.clearRect(0, 0, effectiveWidth, effectiveHeight);
      
      // --- Rejilla del Radar ---
      const gridColor = 'rgba(0, 77, 77, 0.6)'; 
      ctx.strokeStyle = gridColor;
      ctx.lineWidth = 1;
      
      for (let i = 1; i <= 3; i++) { 
        const radius = (maxRadius / 3) * i; 
        ctx.beginPath();
        ctx.arc(centerX, centerY, radius, 0, Math.PI * 2);
        ctx.stroke();
      }

      for (let i = 0; i < 8; i++) {
        const angle = (Math.PI / 4) * i;
        ctx.beginPath();
        ctx.moveTo(centerX + Math.cos(angle) * (maxRadius * 0.2), centerY + Math.sin(angle) * (maxRadius * 0.2)); 
        ctx.lineTo(
          centerX + Math.cos(angle) * maxRadius,
          centerY + Math.sin(angle) * maxRadius
        );
        ctx.stroke();
      }

      ctx.fillStyle = 'rgba(156, 163, 175, 0.7)'; 
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let i = 1; i <= 3; i++) {
        const radius = (maxRadius / 3) * i;
        const distanceLabel = Math.round((MAX_DISPLAY_DISTANCE / 3) * i); 
        ctx.fillText(`${distanceLabel}cm`, centerX + 5, centerY - radius - 8); 
      }

      // --- Barrido del Radar ---
      const sweepColor = '#00ffff'; 
      const gradient = ctx.createRadialGradient(centerX, centerY, 0, centerX, centerY, maxRadius);
      gradient.addColorStop(0, 'rgba(0, 255, 255, 0.05)'); 
      gradient.addColorStop(0.8, 'rgba(0, 255, 255, 0.3)');
      gradient.addColorStop(1, 'rgba(0, 255, 255, 0)'); 

      ctx.save();
      ctx.translate(centerX, centerY);
      ctx.rotate(sweepAngle.current); 
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, maxRadius, -Math.PI / 18, Math.PI / 18); 
      ctx.closePath();
      ctx.fillStyle = gradient;
      ctx.fill();
      
      ctx.strokeStyle = sweepColor;
      ctx.lineWidth = 2;
      ctx.shadowBlur = 10; 
      ctx.shadowColor = sweepColor;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(maxRadius, 0);
      ctx.stroke();
      ctx.shadowBlur = 0; 
      
      ctx.restore(); 

      // --- Objeto Detectado ---      
      if (displayDistance !== null && displayDistance > 0 && displayDistance <= MAX_DISPLAY_DISTANCE) {
        const normalizedDist = (displayDistance / MAX_DISPLAY_DISTANCE) * maxRadius; 
        const objAngle = lastDetectionAngle.current; // Usaremos una ref para guardar el ángulo
        const isAlarming = currentSensorData?.alarmaActiva && !currentSensorData?.alarmaSilenciada && displayDistance <= ALARM_DISTANCE_THRESHOLD;        const objectColor = isAlarming ? '#ff4444' : '#00ffff'; 
        const objectGlowColor = isAlarming ? 'rgba(255, 68, 68, 0.7)' : 'rgba(0, 255, 255, 0.7)';

        ctx.save();
        ctx.translate(centerX, centerY);
        ctx.rotate(objAngle);

        ctx.shadowBlur = 15;
        ctx.shadowColor = objectGlowColor;
        ctx.fillStyle = objectColor;
        ctx.beginPath();
        ctx.arc(normalizedDist, 0, 5, 0, Math.PI * 2); 
        ctx.fill();
        ctx.shadowBlur = 0; 

        ctx.restore(); 

        ctx.fillStyle = '#f9fafb'; 
        ctx.font = 'bold 14px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`${displayDistance.toFixed(1)} cm`, centerX, effectiveHeight - 15); 
      } else {
         ctx.fillStyle = '#9ca3af'; 
         ctx.font = 'bold 14px sans-serif';
         ctx.textAlign = 'center';
         ctx.fillText(`--- cm`, centerX, effectiveHeight - 15); 
      }

      // Incrementar ángulo
      sweepAngle.current += 0.02; 
      if (sweepAngle.current > Math.PI * 2) sweepAngle.current = 0;

      // Siguiente frame
      animationFrameId.current = requestAnimationFrame(draw);
    };

    if (animationFrameId.current) {
        cancelAnimationFrame(animationFrameId.current);
    }
    draw(); 

    // Limpiar
    return () => {
        if (animationFrameId.current) {
            cancelAnimationFrame(animationFrameId.current);
        }
        if (resizeObserver && parent) {
             resizeObserver.unobserve(parent);
        }
    };
  }, []); // Ejecutar solo al montar


  // --- Función para enviar comandos ---
  const sendCommandToServer = async (comando: string) => {
    const effectiveApiUrl = process.env.NEXT_PUBLIC_RPI_SERVER_URL || "https://inherent-rhoda-unsquabbling.ngrok-free.app"; 
    if (!isConnected || !effectiveApiUrl) return;
    
    try {
      await fetch(`${effectiveApiUrl}/control`, { 
        method: 'POST',
        headers: { 
          'Content-Type': 'application/json',
          'ngrok-skip-browser-warning': 'true' 
        },
        body: JSON.stringify({ comando }), 
      });
      console.log('Comando enviado:', comando);

      if (comando === "MODE:MANUAL") setCurrentMode("MANUAL");
      if (comando === "MODE:RADAR") setCurrentMode("RADAR");
            
    } catch (err) {
      console.error('Error al enviar comando:', err);
      setError('Error al enviar comando');
    }
  };

  // --- Manejadores ---
  const sendLcdText = async () => { 
    if (lcdText.trim()) {
      await sendCommandToServer(`LCD:${lcdText}`); 
      setLcdText(''); 
    }
  };
  const handleLcdAuto = () => { sendCommandToServer("LCD_AUTO"); };
  const handleSilenceAlarm = () => { sendCommandToServer("ALARM_OFF"); };
  const handleToggleMode = () => {
      const nextMode = currentMode === 'RADAR' ? 'MANUAL' : 'RADAR';
      sendCommandToServer(`MODE:${nextMode}`); 
  };
  const handleLedRojo = (on: boolean) => sendCommandToServer(on ? "R1" : "R0");
  const handleBuzzer = (on: boolean) => sendCommandToServer(on ? "B1" : "B0");

  // --- Variables de estado para UI ---
  const isAlarmSounding = sensorData?.alarmaActiva && !sensorData?.alarmaSilenciada;
  const isManualMode = currentMode === 'MANUAL';


  return (
    <main className={styles.main}>
      <div className={styles.container}>
        <header className={styles.header}>
          <h1 className={styles.title}>Proyecto Final AC</h1>
          <div className={`${styles.statusPill} ${
            isLoading ? styles.statusLoading :
            isConnected ? styles.statusOnline : styles.statusOffline
          }`}>
             <span style={{ marginRight: '8px', fontSize: '1.5em', lineHeight: '1' }}>
                 {isLoading ? '◌' : isConnected ? '●' : '×'}
             </span> 
            {isLoading ? 'Conectando...' : isConnected ? 'En Línea' : 'Desconectado'}
          </div>
        </header>

        {/* --- Caja de Error --- */}
        {error && ( 
          <div className={styles.errorBox}>
            <strong>Error de Conexión</strong>
            <span>{error}</span>
            <span>Verifique RPi, Ngrok y URL.</span>
          </div>
        )}

        <div className={styles.grid}>
          {/* Radar */}
          <div className={styles.radarContainer}>
            <h2 className={styles.radarTitle}>Radar de Proximidad (0-15cm)</h2> 
            <canvas 
              ref={canvasRef} 
              style={{ width: '100%', height: '100%', display: 'block' }} 
            />
          </div>

          {/* Controles */}
          <div className={styles.controlsColumn}>
            {/* Alarma */}
            <div className={`${styles.alarmBox} ${
              isAlarmSounding ? styles.alarmActive :
              sensorData?.alarmaSilenciada ? styles.alarmSilenced : styles.alarmInactive
            }`}>
              {/* Contenido Alarma Box */}
              {isAlarmSounding ? 'ALARMA ACTIVA' :
               sensorData?.alarmaSilenciada ? 'ALARMA SILENCIADA' : 'CONECTADO'}
            </div>

            <button
              className={styles.buttonSilence}
              onClick={handleSilenceAlarm}
              disabled={!isConnected || sensorData?.alarmaSilenciada === true} 
            >
              Silenciar Alarma
            </button>

            {/* LDR */}
            <div className={styles.cardLdr}>
               {/* Contenido LDR */}
               <div className={styles.cardLdrTitle}>Nivel de Luz</div>
               <div className={styles.cardLdrValue}>{sensorData?.ldr ?? '---'}</div>
            </div>
              
              <button className={styles.buttonMode} onClick={handleToggleMode} disabled={!isConnected}>
                 {/* Texto Botón Modo */}
                 {currentMode === 'RADAR' ? 'Cambiar a Manual' : 'Cambiar a Automático'}
               </button>
            {/* Panel de Control */}
            <div className={styles.controlPanel}>
               {/* Contenido Panel Control */}
               <h3 className={styles.panelTitle}>Control del Sistema</h3>
               {!isManualMode && ( <div className={styles.overlay}> <p>Modo Automático Activo</p> </div> )}
               
               <div className={styles.manualControlsContainer}>
                  {/* Contenido Botones Manuales */}
                  <h4 className={styles.manualControlsTitle}>Controles Manuales</h4>
                  <div>
                    <label className={styles.controlLabel}>LED Rojo</label>
                    <div className={styles.buttonGrid}>
                      <button 
                        className={`${styles.buttonSmall} ${styles.buttonRed}`} 
                        onClick={() => handleLedRojo(true)} 
                        disabled={!isConnected || !isManualMode}
                      >Encender</button>
                      <button 
                        className={`${styles.buttonSmall} ${styles.buttonGray}`} 
                        onClick={() => handleLedRojo(false)} 
                        disabled={!isConnected || !isManualMode}
                      >Apagar</button>
                    </div>
                  </div>
                  <div>
                    <label className={styles.controlLabel}>Buzzer</label>
                    <div className={styles.buttonGrid}>
                       <button 
                         className={`${styles.buttonSmall} ${styles.buttonYellow}`} 
                         onClick={() => handleBuzzer(true)} 
                         disabled={!isConnected || !isManualMode}
                       >Encender</button>
                       <button 
                         className={`${styles.buttonSmall} ${styles.buttonGray}`} 
                         onClick={() => handleBuzzer(false)} 
                         disabled={!isConnected || !isManualMode}
                        >Apagar</button>
                    </div>
                  </div>
               </div>
            </div>

            {/* LCD */}
            <div className={styles.lcdControlBox}>
               {/* Contenido LCD */}
               <h3 className={styles.panelTitle}>Control LCD</h3>
               <input
                 type="text"
                 className={styles.inputLcd}
                 placeholder="Escribe un mensaje (max 32)..."
                 value={lcdText}
                 onChange={(e) => setLcdText(e.target.value)}
                 disabled={!isConnected}
                 maxLength={32}
               />
               <div className={styles.buttonGroupLcd}>
                 <button 
                   className={styles.buttonSend} 
                   onClick={sendLcdText} 
                   disabled={!isConnected || !lcdText.trim()}
                  >
                    Enviar
                 </button>
                 <button 
                   className={styles.buttonAuto} 
                   onClick={handleLcdAuto} 
                   disabled={!isConnected}
                 >
                   Auto
                 </button>
               </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
