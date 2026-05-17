import numpy as np
from fastapi import FastAPI
from pydantic import BaseModel
from typing import List
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"], 
    allow_methods=["*"],
    allow_headers=["*"],
)

class DHParameter(BaseModel):
    theta: float
    d: float
    a: float
    alpha: float

class IKTarget(BaseModel):
    x: float
    y: float
    z: float

# Forward Kinematics Math
def calculate_dh_matrix(theta, d, a, alpha):
    th, al = np.radians(theta), np.radians(alpha)
    return np.array([
        [np.cos(th), -np.sin(th)*np.cos(al),  np.sin(th)*np.sin(al), a*np.cos(th)],
        [np.sin(th),  np.cos(th)*np.cos(al), -np.cos(th)*np.sin(al), a*np.sin(th)],
        [0,           np.sin(al),             np.cos(al),            d],
        [0,           0,                      0,                     1]
    ])

@app.post("/calculate")
def get_kinematics(params: List[DHParameter]):
    T = np.eye(4)
    joint_positions = [{"x": 0.0, "y": 0.0, "z": 0.0}] 
    for p in params:
        A = calculate_dh_matrix(p.theta, p.d, p.a, p.alpha)
        T = np.dot(T, A)
        joint_positions.append({"x": float(T[0,3]), "y": float(T[1,3]), "z": float(T[2,3])})
    return {"all_joints": joint_positions}

# Inverse Kinematics Engine
@app.post("/calculate_ik")
def get_inverse_kinematics(target: IKTarget):
    d1, a2, a3 = 5.0, 5.0, 5.0  # Link lengths
    x, y, z = target.x, target.y, target.z

    try:
        theta1 = np.arctan2(y, x)
        r = np.sqrt(x**2 + y**2)
        z_prime = z - d1  
        
        D = np.sqrt(r**2 + z_prime**2)
        
        cos_theta3 = (D**2 - a2**2 - a3**2) / (2 * a2 * a3)
        cos_theta3 = np.clip(cos_theta3, -1.0, 1.0) 
        theta3 = np.arccos(cos_theta3)
        
        theta2 = np.arctan2(z_prime, r) - np.arctan2(a3 * np.sin(theta3), a2 + a3 * np.cos(theta3))
        
        return {
            "success": True,
            "angles": [float(np.degrees(theta1)), float(np.degrees(theta2)), float(np.degrees(theta3))]
        }
    except Exception as e:
        return {"success": False, "error": str(e)}