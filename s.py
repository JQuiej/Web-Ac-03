import time
import eventlet
eventlet.monkey_patch()
from flask import Flask
from flask_socketio import SocketIO
from flask_cors import CORS
from RPLCD.i2c import CharLCD
import board # Librería de CircuitPython para acceder al hardware de la placa (pines, buses I2C, etc.)
import adafruit_mpu6050 # Librería de Adafruit específica para el sensor MPU6050
from threading import Thread

#CONFIGURACIÓN DE HARDWARE
#Direcciones I2C de las pantallas LCD. Estas se definen en el hardware de cada módulo.
LCD1_ADDR = 0x26
LCD2_ADDR = 0x27

#CONFIGURACIÓN DEL SERVIDOR WEB
#Se crea la aplicación web con Flask.
app = Flask(__name__)
# Se definen los orígenes permitidos para las conexiones
origins = [
    "http://localhost:3000",
    "https://ac-web-theta.vercel.app"
]
#Se inicializa SocketIO para la comunicación en tiempo real (WebSockets),
#permitiendo los orígenes definidos y usando 'eventlet' para el manejo asíncrono.
socketio = SocketIO(app, cors_allowed_origins=origins, async_mode='eventlet')

#INICIALIZACIÓN DE DISPOSITIVOS
# Se declaran las variables para los dispositivos como None. Si la inicialización falla,
# mantendrán este valor y el código posterior podrá verificar si el dispositivo está disponible.
lcd1, lcd2, sensor = None, None, None

#Bloque try-except para la primera LCD. Si falla, el programa no se detiene,
#simplemente informa del error y continúa.
try:
    #Se inicializa la LCD1 especificando el tipo de expansor I2C (PCF8574), su dirección,
    #el puerto del bus I2C de la Pi (el puerto 1 es el estándar), y el tamaño.
    lcd1 = CharLCD(i2c_expander='PCF8574', address=LCD1_ADDR, port=1, cols=16, rows=2)
    lcd1.clear()
    lcd1.write_string("Pantalla 1 OK")
    print("Pantalla 1 (0x26) inicializada correctamente.")
except Exception as e:
    print(f"Error al inicializar Pantalla 1 (0x26): {e}")

try:
    lcd2 = CharLCD(i2c_expander='PCF8574', address=LCD2_ADDR, port=1, cols=16, rows=2)
    lcd2.clear()
    lcd2.write_string("Pantalla 2 OK")
    print("Pantalla 2 (0x27) inicializada correctamente.")
except Exception as e:
    print(f"Error al inicializar Pantalla 2 (0x27): {e}")

try:
    #'board.I2C()' inicializa el bus I2C principal de la Raspberry Pi.
    #No se refiere a un dispositivo, sino al canal de comunicación completo.
    i2c = board.I2C()
    #La librería de Adafruit toma el objeto 'i2c' (el bus) y automáticamente
    #busca el sensor en su dirección I2C por defecto (0x68).
    sensor = adafruit_mpu6050.MPU6050(i2c)
    print("Sensor GY-521 (0x68) inicializado con la librería Adafruit.")
except Exception as e:
    print(f"Error al inicializar GY-521 con Adafruit: {e}")

#LÓGICA DEL SENSOR (HILO SECUNDARIO)
#Esta variable actúa como un interruptor para controlar si las LCDs deben mostrar
#los datos del sensor o un mensaje personalizado enviado desde la web.
sensor_lcd_update_active = True

def sensor_reading_loop():
    #Esta función se ejecuta en un hilo separado e infinito para leer continuamente
    #los datos del sensor sin bloquear el servidor web.
    
    print("Iniciando monitoreo de sensor en un hilo separado...")
    while True:
        #Solo se ejecuta si el sensor se inicializó correctamente.
        if sensor:
            try:
                #Se leen los datos de aceleración y giroscopio.
                accel_x, accel_y, accel_z = sensor.acceleration
                gyro_x, gyro_y, gyro_z = sensor.gyro
                
                #Se prepara un diccionario con los datos redondeados para enviar a la web.
                data_to_send = {
                    'ax': round(accel_x, 2), 'ay': round(accel_y, 2), 'az': round(accel_z, 2),
                    'gx': round(gyro_x, 2), 'gy': round(gyro_y, 2), 'gz': round(gyro_z, 2)
                }
                
                #Se emite el evento 'sensor_update' a todos los clientes web conectados.
                socketio.emit('sensor_update', data_to_send)
                
                #Si el interruptor está activado, se actualizan las LCDs con los datos del sensor.
                if sensor_lcd_update_active:
                    if lcd1:
                        lcd1.cursor_pos = (0, 0); lcd1.write_string(f"AX: {data_to_send['ax']:.2f}      ") 
                        lcd1.cursor_pos = (1, 0); lcd1.write_string(f"AY: {data_to_send['ay']:.2f}      ")
                    if lcd2:
                        lcd2.cursor_pos = (0, 0); lcd2.write_string(f"GX: {data_to_send['gx']:.2f}      ")
                        lcd2.cursor_pos = (1, 0); lcd2.write_string(f"GY: {data_to_send['gy']:.2f}      ")
            except Exception as e:
                print(f"!!! Error leyendo el sensor o actualizando LCDs: {e}")
        
        #Pequeña pausa para no saturar la CPU y definir la frecuencia de muestreo (aprox 10Hz).
        time.sleep(0.1)

#EVENTOS DE WEBSOCKET
@socketio.on('connect')
def handle_connect():
    #Se ejecuta cuando un cliente se conecta al servidor WebSocket.
    print('>>> ¡Cliente web conectado! <<<')

@socketio.on('disconnect')
def handle_disconnect():
    #Se ejecuta cuando un cliente se desconecta.
    print('--- Cliente web desconectado. ---')

@socketio.on('update_lcd')
def handle_lcd_update(data):
   
    #Manejador para el evento 'update_lcd' enviado desde la web.
    #Permite escribir texto personalizado en una de las pantallas.
    
    global sensor_lcd_update_active
    # Se desactiva la actualización automática desde el sensor para tomar control de las pantallas.
    sensor_lcd_update_active = False
    print(f"Recibido comando para LCD: {data}. Actualización automática de LCD pausada.")
    
    #Se determina a qué pantalla (1 o 2) se va a escribir.
    target_lcd = lcd1 if data.get('screen') == 1 else lcd2
    line_num = data.get('line', 0)
    text = data.get('text', '')

    if target_lcd:
        # Se limpia la línea específica antes de escribir para evitar caracteres residuales.
        target_lcd.cursor_pos = (line_num, 0)
        target_lcd.write_string(' ' * 16)
        # Se escribe el nuevo texto, truncado a 16 caracteres para que quepa.
        target_lcd.cursor_pos = (line_num, 0)
        target_lcd.write_string(text[:16])

@socketio.on('clear_lcds')
def handle_clear_lcds(data):
  
    #Manejador para el evento 'clear_lcds'. Limpia ambas pantallas y devuelve
    #el control al bucle del sensor para que muestre sus datos de nuevo.
    
    global sensor_lcd_update_active
    print("Recibido comando para limpiar LCDs y reanudar la telemetría.")
    if lcd1: lcd1.clear()
    if lcd2: lcd2.clear()
    # Se reactiva la actualización automática desde el sensor.
    sensor_lcd_update_active = True

# --- PUNTO DE ENTRADA PRINCIPAL ---
if __name__ == '__main__':
    # Se crea el hilo para la lectura del sensor.
    sensor_thread = Thread(target=sensor_reading_loop)
    # 'daemon = True' asegura que este hilo secundario se cerrará automáticamente
    # cuando el programa principal (el servidor) se detenga.
    sensor_thread.daemon = True
    # Se inicia la ejecución del hilo.
    sensor_thread.start()
    
    print("Iniciando el servidor Flask-SocketIO en el puerto 5000")
    # Se ejecuta el servidor, escuchando en todas las interfaces de red ('0.0.0.0').
    socketio.run(app, host='0.0.0.0', port=5000)
