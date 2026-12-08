"""PMDG 777 reader for OFP Tower (read-only).

The PMDG 777 shares its cockpit state and its CDU screens with external programs through
SimConnect client data areas (PMDG_777X_SDK.h, shipped in the aircraft's Documentation\\SDK).
They are only filled when the aircraft's work\\777_Options.ini has:

    [SDK]
    EnableDataBroadcast=1
    EnableCDUBroadcast.0=1      (left CDU)
    EnableCDUBroadcast.1=1      (right CDU)

and the aircraft was (re)loaded after that. This module opens its own SimConnect connection,
subscribes to those areas and keeps the latest copy; it never writes anything to the sim or
to the aircraft (no events, no control area).
"""
import ctypes
import sys
import threading
import time
from ctypes import (POINTER, Structure, byref, c_bool, c_byte, c_char, c_char_p, c_float, c_int,
                    c_short, c_ubyte, c_uint, c_ushort, c_void_p, sizeof)
from ctypes import wintypes

DATA_NAME = b"PMDG_777X_Data"
DATA_ID = 0x504D4447
DATA_DEF = 0x504D4448
CDU_NAMES = [b"PMDG_777X_CDU_0", b"PMDG_777X_CDU_1", b"PMDG_777X_CDU_2"]
CDU_IDS = [0x4E477835, 0x4E477836, 0x4E477837]
CDU_DEFS = [0x4E477838, 0x4E477839, 0x4E47783A]
CDU_COLUMNS, CDU_ROWS = 24, 14
CDU_SIZE = CDU_COLUMNS * CDU_ROWS * 3 + 1          # cells + bool Powered

REQ_DATA = 1
REQ_CDU = [11, 12, 13]

RECV_EXCEPTION, RECV_OPEN, RECV_QUIT, RECV_CLIENT_DATA = 1, 2, 3, 16
PERIOD_ON_SET = 3
PERIOD_SECOND = 4                                  # the CDU areas only answer to timed requests
FLAG_CHANGED = 1
CLIENT_DATA_HEADER = 40                            # SIMCONNECT_RECV_CLIENT_DATA up to dwData
RESUBSCRIBE_S = 30                                 # no data yet after this long: reconnect and ask again

# PMDG_777X_Data fields in header order (name, ctypes type, array length).
FIELDS = [
    ('ICE_WindowHeatBackUp_Sw_OFF', 'c_bool', 2),
    ('ELEC_StandbyPowerSw', 'c_ubyte', 1),
    ('FCTL_WingHydValve_Sw_SHUT_OFF', 'c_bool', 3),
    ('FCTL_TailHydValve_Sw_SHUT_OFF', 'c_bool', 3),
    ('FCTL_annunTailHydVALVE_CLOSED', 'c_bool', 3),
    ('FCTL_annunWingHydVALVE_CLOSED', 'c_bool', 3),
    ('FCTL_PrimFltComputersSw_AUTO', 'c_bool', 1),
    ('FCTL_annunPrimFltComputersDISC', 'c_bool', 1),
    ('APU_Power_Sw_TEST', 'c_bool', 1),
    ('ENG_EECPower_Sw_TEST', 'c_bool', 2),
    ('ELEC_TowingPower_Sw_BATT', 'c_bool', 1),
    ('ELEC_annunTowingPowerON_BATT', 'c_bool', 1),
    ('AIR_CargoTemp_Selector', 'c_ubyte', 2),
    ('AIR_CargoTemp_MainDeckFwd_Sel', 'c_ubyte', 1),
    ('AIR_CargoTemp_MainDeckAft_Sel', 'c_ubyte', 1),
    ('AIR_CargoTemp_LowerFwd_Sel', 'c_ubyte', 1),
    ('AIR_CargoTemp_LowerAft_Sel', 'c_ubyte', 1),
    ('ADIRU_Sw_On', 'c_bool', 1),
    ('ADIRU_annunOFF', 'c_bool', 1),
    ('ADIRU_annunON_BAT', 'c_bool', 1),
    ('FCTL_ThrustAsymComp_Sw_AUTO', 'c_bool', 1),
    ('FCTL_annunThrustAsymCompOFF', 'c_bool', 1),
    ('ELEC_CabUtilSw', 'c_bool', 1),
    ('ELEC_annunCabUtilOFF', 'c_bool', 1),
    ('ELEC_IFEPassSeatsSw', 'c_bool', 1),
    ('ELEC_annunIFEPassSeatsOFF', 'c_bool', 1),
    ('ELEC_Battery_Sw_ON', 'c_bool', 1),
    ('ELEC_annunBattery_OFF', 'c_bool', 1),
    ('ELEC_annunAPU_GEN_OFF', 'c_bool', 1),
    ('ELEC_APUGen_Sw_ON', 'c_bool', 1),
    ('ELEC_APU_Selector', 'c_ubyte', 1),
    ('ELEC_annunAPU_FAULT', 'c_bool', 1),
    ('ELEC_BusTie_Sw_AUTO', 'c_bool', 2),
    ('ELEC_annunBusTieISLN', 'c_bool', 2),
    ('ELEC_ExtPwrSw', 'c_bool', 2),
    ('ELEC_annunExtPowr_ON', 'c_bool', 2),
    ('ELEC_annunExtPowr_AVAIL', 'c_bool', 2),
    ('ELEC_Gen_Sw_ON', 'c_bool', 2),
    ('ELEC_annunGenOFF', 'c_bool', 2),
    ('ELEC_BackupGen_Sw_ON', 'c_bool', 2),
    ('ELEC_annunBackupGenOFF', 'c_bool', 2),
    ('ELEC_IDGDiscSw', 'c_bool', 2),
    ('ELEC_annunIDGDiscDRIVE', 'c_bool', 2),
    ('WIPERS_Selector', 'c_ubyte', 2),
    ('LTS_EmerLightsSelector', 'c_ubyte', 1),
    ('COMM_ServiceInterphoneSw', 'c_bool', 1),
    ('OXY_PassOxygen_Sw_On', 'c_bool', 1),
    ('OXY_annunPassOxygenON', 'c_bool', 1),
    ('ICE_WindowHeat_Sw_ON', 'c_bool', 4),
    ('ICE_annunWindowHeatINOP', 'c_bool', 4),
    ('HYD_RamAirTurbineSw', 'c_bool', 1),
    ('HYD_annunRamAirTurbinePRESS', 'c_bool', 1),
    ('HYD_annunRamAirTurbineUNLKD', 'c_bool', 1),
    ('HYD_PrimaryEngPump_Sw_ON', 'c_bool', 2),
    ('HYD_PrimaryElecPump_Sw_ON', 'c_bool', 2),
    ('HYD_DemandElecPump_Selector', 'c_ubyte', 2),
    ('HYD_DemandAirPump_Selector', 'c_ubyte', 2),
    ('HYD_annunPrimaryEngPumpFAULT', 'c_bool', 2),
    ('HYD_annunPrimaryElecPumpFAULT', 'c_bool', 2),
    ('HYD_annunDemandElecPumpFAULT', 'c_bool', 2),
    ('HYD_annunDemandAirPumpFAULT', 'c_bool', 2),
    ('SIGNS_NoSmokingSelector', 'c_ubyte', 1),
    ('SIGNS_SeatBeltsSelector', 'c_ubyte', 1),
    ('LTS_DomeLightKnob', 'c_ubyte', 1),
    ('LTS_CircuitBreakerKnob', 'c_ubyte', 1),
    ('LTS_OvereadPanelKnob', 'c_ubyte', 1),
    ('LTS_GlareshieldPNLlKnob', 'c_ubyte', 1),
    ('LTS_GlareshieldFLOODKnob', 'c_ubyte', 1),
    ('LTS_Storm_Sw_ON', 'c_bool', 1),
    ('LTS_MasterBright_Sw_ON', 'c_bool', 1),
    ('LTS_MasterBrigntKnob', 'c_ubyte', 1),
    ('LTS_IndLightsTestSw', 'c_ubyte', 1),
    ('LTS_LandingLights_Sw_ON', 'c_bool', 3),
    ('LTS_Beacon_Sw_ON', 'c_bool', 1),
    ('LTS_NAV_Sw_ON', 'c_bool', 1),
    ('LTS_Logo_Sw_ON', 'c_bool', 1),
    ('LTS_Wing_Sw_ON', 'c_bool', 1),
    ('LTS_RunwayTurnoff_Sw_ON', 'c_bool', 2),
    ('LTS_Taxi_Sw_ON', 'c_bool', 1),
    ('LTS_Strobe_Sw_ON', 'c_bool', 1),
    ('FIRE_CargoFire_Sw_Arm', 'c_bool', 2),
    ('FIRE_annunCargoFire', 'c_bool', 2),
    ('FIRE_CargoFireDisch_Sw', 'c_bool', 1),
    ('FIRE_annunCargoDISCH', 'c_bool', 1),
    ('FIRE_FireOvhtTest_Sw', 'c_bool', 1),
    ('FIRE_APUHandle', 'c_ubyte', 1),
    ('FIRE_APUHandleUnlock_Sw', 'c_bool', 1),
    ('FIRE_annunAPU_BTL_DISCH', 'c_bool', 1),
    ('FIRE_EngineHandleIlluminated', 'c_bool', 2),
    ('FIRE_APUHandleIlluminated', 'c_bool', 1),
    ('FIRE_EngineHandleIsUnlocked', 'c_bool', 2),
    ('FIRE_APUHandleIsUnlocked', 'c_bool', 1),
    ('FIRE_annunMainDeckCargoFire', 'c_bool', 1),
    ('FIRE_annunCargoDEPR', 'c_bool', 1),
    ('ENG_EECMode_Sw_NORM', 'c_bool', 2),
    ('ENG_Start_Selector', 'c_ubyte', 2),
    ('ENG_Autostart_Sw_ON', 'c_bool', 1),
    ('ENG_annunALTN', 'c_bool', 2),
    ('ENG_annunAutostartOFF', 'c_bool', 1),
    ('FUEL_CrossFeedFwd_Sw', 'c_bool', 1),
    ('FUEL_CrossFeedAft_Sw', 'c_bool', 1),
    ('FUEL_PumpFwd_Sw', 'c_bool', 2),
    ('FUEL_PumpAft_Sw', 'c_bool', 2),
    ('FUEL_PumpCtr_Sw', 'c_bool', 2),
    ('FUEL_JettisonNozle_Sw', 'c_bool', 2),
    ('FUEL_JettisonArm_Sw', 'c_bool', 1),
    ('FUEL_FuelToRemain_Sw_Pulled', 'c_bool', 1),
    ('FUEL_FuelToRemain_Selector', 'c_ubyte', 1),
    ('FUEL_annunFwdXFEED_VALVE', 'c_bool', 1),
    ('FUEL_annunAftXFEED_VALVE', 'c_bool', 1),
    ('FUEL_annunLOWPRESS_Fwd', 'c_bool', 2),
    ('FUEL_annunLOWPRESS_Aft', 'c_bool', 2),
    ('FUEL_annunLOWPRESS_Ctr', 'c_bool', 2),
    ('FUEL_annunJettisonNozleVALVE', 'c_bool', 2),
    ('FUEL_annunArmFAULT', 'c_bool', 1),
    ('ICE_WingAntiIceSw', 'c_ubyte', 1),
    ('ICE_EngAntiIceSw', 'c_ubyte', 2),
    ('AIR_Pack_Sw_AUTO', 'c_bool', 2),
    ('AIR_TrimAir_Sw_On', 'c_bool', 2),
    ('AIR_RecircFan_Sw_On', 'c_bool', 2),
    ('AIR_TempSelector', 'c_ubyte', 2),
    ('AIR_AirCondReset_Sw_Pushed', 'c_bool', 1),
    ('AIR_EquipCooling_Sw_AUTO', 'c_bool', 1),
    ('AIR_Gasper_Sw_On', 'c_bool', 1),
    ('AIR_annunPackOFF', 'c_bool', 2),
    ('AIR_annunTrimAirFAULT', 'c_bool', 2),
    ('AIR_annunEquipCoolingOVRD', 'c_bool', 1),
    ('AIR_AltnVentSw_ON', 'c_bool', 1),
    ('AIR_annunAltnVentFAULT', 'c_bool', 1),
    ('AIR_MainDeckFlowSw_NORM', 'c_bool', 1),
    ('AIR_EngBleedAir_Sw_AUTO', 'c_bool', 2),
    ('AIR_APUBleedAir_Sw_AUTO', 'c_bool', 1),
    ('AIR_IsolationValve_Sw', 'c_bool', 2),
    ('AIR_CtrIsolationValve_Sw', 'c_bool', 1),
    ('AIR_annunEngBleedAirOFF', 'c_bool', 2),
    ('AIR_annunAPUBleedAirOFF', 'c_bool', 1),
    ('AIR_annunIsolationValveCLOSED', 'c_bool', 2),
    ('AIR_annunCtrIsolationValveCLOSED', 'c_bool', 1),
    ('AIR_OutflowValve_Sw_AUTO', 'c_bool', 2),
    ('AIR_OutflowValveManual_Selector', 'c_ubyte', 2),
    ('AIR_LdgAlt_Sw_Pulled', 'c_bool', 1),
    ('AIR_LdgAlt_Selector', 'c_ubyte', 1),
    ('AIR_annunOutflowValve_MAN', 'c_bool', 2),
    ('GEAR_Lever', 'c_ubyte', 1),
    ('GEAR_LockOvrd_Sw', 'c_bool', 1),
    ('GEAR_AltnGear_Sw_DOWN', 'c_bool', 1),
    ('GPWS_FlapInhibitSw_OVRD', 'c_bool', 1),
    ('GPWS_GearInhibitSw_OVRD', 'c_bool', 1),
    ('GPWS_TerrInhibitSw_OVRD', 'c_bool', 1),
    ('GPWS_RunwayOvrdSw_OVRD', 'c_bool', 1),
    ('GPWS_GSInhibit_Sw', 'c_bool', 1),
    ('GPWS_annunGND_PROX_top', 'c_bool', 1),
    ('GPWS_annunGND_PROX_bottom', 'c_bool', 1),
    ('BRAKES_AutobrakeSelector', 'c_ubyte', 1),
    ('ISFD_Baro_Sw_Pushed', 'c_bool', 1),
    ('ISFD_RST_Sw_Pushed', 'c_bool', 1),
    ('ISFD_Minus_Sw_Pushed', 'c_bool', 1),
    ('ISFD_Plus_Sw_Pushed', 'c_bool', 1),
    ('ISFD_APP_Sw_Pushed', 'c_bool', 1),
    ('ISFD_HP_IN_Sw_Pushed', 'c_bool', 1),
    ('ISP_Nav_L_Sw_CDU', 'c_bool', 1),
    ('ISP_DsplCtrl_L_Sw_Altn', 'c_bool', 1),
    ('ISP_AirDataAtt_L_Sw_Altn', 'c_bool', 1),
    ('DSP_InbdDspl_L_Selector', 'c_ubyte', 1),
    ('EFIS_HdgRef_Sw_Norm', 'c_bool', 1),
    ('EFIS_annunHdgRefTRUE', 'c_bool', 1),
    ('BRAKES_BrakePressNeedle', 'c_int', 1),
    ('BRAKES_annunBRAKE_SOURCE', 'c_bool', 1),
    ('ISP_Nav_R_Sw_CDU', 'c_bool', 1),
    ('ISP_DsplCtrl_R_Sw_Altn', 'c_bool', 1),
    ('ISP_AirDataAtt_R_Sw_Altn', 'c_bool', 1),
    ('ISP_FMC_Selector', 'c_ubyte', 1),
    ('DSP_InbdDspl_R_Selector', 'c_ubyte', 1),
    ('AIR_ShoulderHeaterKnob', 'c_ubyte', 2),
    ('AIR_FootHeaterSelector', 'c_ubyte', 2),
    ('LTS_LeftFwdPanelPNLKnob', 'c_ubyte', 1),
    ('LTS_LeftFwdPanelFLOODKnob', 'c_ubyte', 1),
    ('LTS_LeftOutbdDsplBRIGHTNESSKnob', 'c_ubyte', 1),
    ('LTS_LeftInbdDsplBRIGHTNESSKnob', 'c_ubyte', 1),
    ('LTS_RightFwdPanelPNLKnob', 'c_ubyte', 1),
    ('LTS_RightFwdPanelFLOODKnob', 'c_ubyte', 1),
    ('LTS_RightInbdDsplBRIGHTNESSKnob', 'c_ubyte', 1),
    ('LTS_RightOutbdDsplBRIGHTNESSKnob', 'c_ubyte', 1),
    ('CHR_Chr_Sw_Pushed', 'c_bool', 2),
    ('CHR_TimeDate_Sw_Pushed', 'c_bool', 2),
    ('CHR_TimeDate_Selector', 'c_ubyte', 2),
    ('CHR_Set_Selector', 'c_ubyte', 2),
    ('CHR_ET_Selector', 'c_ubyte', 2),
    ('EFIS_MinsSelBARO', 'c_bool', 2),
    ('EFIS_BaroSelHPA', 'c_bool', 2),
    ('EFIS_VORADFSel1', 'c_ubyte', 2),
    ('EFIS_VORADFSel2', 'c_ubyte', 2),
    ('EFIS_ModeSel', 'c_ubyte', 2),
    ('EFIS_RangeSel', 'c_ubyte', 2),
    ('EFIS_MinsKnob', 'c_ubyte', 2),
    ('EFIS_BaroKnob', 'c_ubyte', 2),
    ('EFIS_MinsRST_Sw_Pushed', 'c_bool', 2),
    ('EFIS_BaroSTD_Sw_Pushed', 'c_bool', 2),
    ('EFIS_ModeCTR_Sw_Pushed', 'c_bool', 2),
    ('EFIS_RangeTFC_Sw_Pushed', 'c_bool', 2),
    ('EFIS_WXR_Sw_Pushed', 'c_bool', 2),
    ('EFIS_STA_Sw_Pushed', 'c_bool', 2),
    ('EFIS_WPT_Sw_Pushed', 'c_bool', 2),
    ('EFIS_ARPT_Sw_Pushed', 'c_bool', 2),
    ('EFIS_DATA_Sw_Pushed', 'c_bool', 2),
    ('EFIS_POS_Sw_Pushed', 'c_bool', 2),
    ('EFIS_TERR_Sw_Pushed', 'c_bool', 2),
    ('MCP_IASMach', 'c_float', 1),
    ('MCP_IASBlank', 'c_bool', 1),
    ('MCP_Heading', 'c_ushort', 1),
    ('MCP_Altitude', 'c_ushort', 1),
    ('MCP_VertSpeed', 'c_short', 1),
    ('MCP_FPA', 'c_float', 1),
    ('MCP_VertSpeedBlank', 'c_bool', 1),
    ('MCP_FD_Sw_On', 'c_bool', 2),
    ('MCP_ATArm_Sw_On', 'c_bool', 2),
    ('MCP_BankLimitSel', 'c_ubyte', 1),
    ('MCP_AltIncrSel', 'c_bool', 1),
    ('MCP_DisengageBar', 'c_bool', 1),
    ('MCP_Speed_Dial', 'c_ubyte', 1),
    ('MCP_Heading_Dial', 'c_ubyte', 1),
    ('MCP_Altitude_Dial', 'c_ubyte', 1),
    ('MCP_VS_Wheel', 'c_ubyte', 1),
    ('MCP_HDGDial_Mode', 'c_ubyte', 1),
    ('MCP_VSDial_Mode', 'c_ubyte', 1),
    ('MCP_AP_Sw_Pushed', 'c_bool', 2),
    ('MCP_CLB_CON_Sw_Pushed', 'c_bool', 1),
    ('MCP_AT_Sw_Pushed', 'c_bool', 1),
    ('MCP_LNAV_Sw_Pushed', 'c_bool', 1),
    ('MCP_VNAV_Sw_Pushed', 'c_bool', 1),
    ('MCP_FLCH_Sw_Pushed', 'c_bool', 1),
    ('MCP_HDG_HOLD_Sw_Pushed', 'c_bool', 1),
    ('MCP_VS_FPA_Sw_Pushed', 'c_bool', 1),
    ('MCP_ALT_HOLD_Sw_Pushed', 'c_bool', 1),
    ('MCP_LOC_Sw_Pushed', 'c_bool', 1),
    ('MCP_APP_Sw_Pushed', 'c_bool', 1),
    ('MCP_Speeed_Sw_Pushed', 'c_bool', 1),
    ('MCP_Heading_Sw_Pushed', 'c_bool', 1),
    ('MCP_Altitude_Sw_Pushed', 'c_bool', 1),
    ('MCP_IAS_MACH_Toggle_Sw_Pushed', 'c_bool', 1),
    ('MCP_HDG_TRK_Toggle_Sw_Pushed', 'c_bool', 1),
    ('MCP_VS_FPA_Toggle_Sw_Pushed', 'c_bool', 1),
    ('MCP_annunAP', 'c_bool', 2),
    ('MCP_annunAT', 'c_bool', 1),
    ('MCP_annunLNAV', 'c_bool', 1),
    ('MCP_annunVNAV', 'c_bool', 1),
    ('MCP_annunFLCH', 'c_bool', 1),
    ('MCP_annunHDG_HOLD', 'c_bool', 1),
    ('MCP_annunVS_FPA', 'c_bool', 1),
    ('MCP_annunALT_HOLD', 'c_bool', 1),
    ('MCP_annunLOC', 'c_bool', 1),
    ('MCP_annunAPP', 'c_bool', 1),
    ('DSP_L_INBD_Sw', 'c_bool', 1),
    ('DSP_R_INBD_Sw', 'c_bool', 1),
    ('DSP_LWR_CTR_Sw', 'c_bool', 1),
    ('DSP_ENG_Sw', 'c_bool', 1),
    ('DSP_STAT_Sw', 'c_bool', 1),
    ('DSP_ELEC_Sw', 'c_bool', 1),
    ('DSP_HYD_Sw', 'c_bool', 1),
    ('DSP_FUEL_Sw', 'c_bool', 1),
    ('DSP_AIR_Sw', 'c_bool', 1),
    ('DSP_DOOR_Sw', 'c_bool', 1),
    ('DSP_GEAR_Sw', 'c_bool', 1),
    ('DSP_FCTL_Sw', 'c_bool', 1),
    ('DSP_CAM_Sw', 'c_bool', 1),
    ('DSP_CHKL_Sw', 'c_bool', 1),
    ('DSP_COMM_Sw', 'c_bool', 1),
    ('DSP_NAV_Sw', 'c_bool', 1),
    ('DSP_CANC_RCL_Sw', 'c_bool', 1),
    ('DSP_annunL_INBD', 'c_bool', 1),
    ('DSP_annunR_INBD', 'c_bool', 1),
    ('DSP_annunLWR_CTR', 'c_bool', 1),
    ('WARN_Reset_Sw_Pushed', 'c_bool', 2),
    ('WARN_annunMASTER_WARNING', 'c_bool', 2),
    ('WARN_annunMASTER_CAUTION', 'c_bool', 2),
    ('ISP_DsplCtrl_C_Sw_Altn', 'c_bool', 1),
    ('LTS_UpperDsplBRIGHTNESSKnob', 'c_ubyte', 1),
    ('LTS_LowerDsplBRIGHTNESSKnob', 'c_ubyte', 1),
    ('EICAS_EventRcd_Sw_Pushed', 'c_bool', 1),
    ('CDU_annunEXEC', 'c_bool', 3),
    ('CDU_annunDSPY', 'c_bool', 3),
    ('CDU_annunFAIL', 'c_bool', 3),
    ('CDU_annunMSG', 'c_bool', 3),
    ('CDU_annunOFST', 'c_bool', 3),
    ('CDU_BrtKnob', 'c_ubyte', 3),
    ('FCTL_AltnFlaps_Sw_ARM', 'c_bool', 1),
    ('FCTL_AltnFlaps_Control_Sw', 'c_ubyte', 1),
    ('FCTL_StabCutOutSw_C_NORMAL', 'c_bool', 1),
    ('FCTL_StabCutOutSw_R_NORMAL', 'c_bool', 1),
    ('FCTL_AltnPitch_Lever', 'c_ubyte', 1),
    ('FCTL_Speedbrake_Lever', 'c_ubyte', 1),
    ('FCTL_Flaps_Lever', 'c_ubyte', 1),
    ('ENG_FuelControl_Sw_RUN', 'c_bool', 2),
    ('BRAKES_ParkingBrakeLeverOn', 'c_bool', 1),
    ('COMM_SelectedMic', 'c_ubyte', 3),
    ('COMM_ReceiverSwitches', 'c_ushort', 3),
    ('COMM_OBSAudio_Selector', 'c_ubyte', 1),
    ('COMM_SelectedRadio', 'c_ubyte', 3),
    ('COMM_RadioTransfer_Sw_Pushed', 'c_bool', 3),
    ('COMM_RadioPanelOff', 'c_bool', 3),
    ('COMM_annunAM', 'c_bool', 3),
    ('XPDR_XpndrSelector_R', 'c_bool', 1),
    ('XPDR_AltSourceSel_ALTN', 'c_bool', 1),
    ('XPDR_ModeSel', 'c_ubyte', 1),
    ('XPDR_Ident_Sw_Pushed', 'c_bool', 1),
    ('FIRE_EngineHandle', 'c_ubyte', 2),
    ('FIRE_EngineHandleUnlock_Sw', 'c_bool', 2),
    ('FIRE_annunENG_BTL_DISCH', 'c_bool', 2),
    ('FCTL_AileronTrim_Switches', 'c_ubyte', 1),
    ('FCTL_RudderTrim_Knob', 'c_ubyte', 1),
    ('FCTL_RudderTrimCancel_Sw_Pushed', 'c_bool', 1),
    ('EVAC_Command_Sw_ON', 'c_bool', 1),
    ('EVAC_PressToTest_Sw_Pressed', 'c_bool', 1),
    ('EVAC_HornSutOff_Sw_Pulled', 'c_bool', 1),
    ('EVAC_LightIlluminated', 'c_bool', 1),
    ('LTS_AisleStandPNLKnob', 'c_ubyte', 1),
    ('LTS_AisleStandFLOODKnob', 'c_ubyte', 1),
    ('LTS_FloorLightsSw', 'c_ubyte', 1),
    ('DOOR_state', 'c_ubyte', 16),
    ('DOOR_CockpitDoorOpen', 'c_bool', 1),
    ('ENG_StartValve', 'c_bool', 2),
    ('AIR_DuctPress', 'c_float', 2),
    ('FUEL_QtyCenter', 'c_float', 1),
    ('FUEL_QtyLeft', 'c_float', 1),
    ('FUEL_QtyRight', 'c_float', 1),
    ('FUEL_QtyAux', 'c_float', 1),
    ('IRS_aligned', 'c_bool', 1),
    ('EFIS_BaroMinimumsSet', 'c_bool', 2),
    ('EFIS_BaroMinimums', 'c_int', 2),
    ('EFIS_RadioMinimumsSet', 'c_bool', 2),
    ('EFIS_RadioMinimums', 'c_int', 2),
    ('EFIS_Display', 'c_ubyte', 6),
    ('AircraftModel', 'c_ubyte', 1),
    ('WeightInKg', 'c_bool', 1),
    ('GPWS_V1CallEnabled', 'c_bool', 1),
    ('GroundConnAvailable', 'c_bool', 1),
    ('FMC_TakeoffFlaps', 'c_ubyte', 1),
    ('FMC_V1', 'c_ubyte', 1),
    ('FMC_VR', 'c_ubyte', 1),
    ('FMC_V2', 'c_ubyte', 1),
    ('FMC_ThrustRedAlt', 'c_ushort', 1),
    ('FMC_AccelerationAlt', 'c_ushort', 1),
    ('FMC_EOAccelerationAlt', 'c_ushort', 1),
    ('FMC_LandingFlaps', 'c_ubyte', 1),
    ('FMC_LandingVREF', 'c_ubyte', 1),
    ('FMC_CruiseAlt', 'c_ushort', 1),
    ('FMC_LandingAltitude', 'c_short', 1),
    ('FMC_TransitionAlt', 'c_ushort', 1),
    ('FMC_TransitionLevel', 'c_ushort', 1),
    ('FMC_PerfInputComplete', 'c_bool', 1),
    ('FMC_DistanceToTOD', 'c_float', 1),
    ('FMC_DistanceToDest', 'c_float', 1),
    ('FMC_flightNumber', 'c_char', 9),
    ('WheelChocksSet', 'c_bool', 1),
    ('APURunning', 'c_bool', 1),
    ('FMC_ThrustLimitMode', 'c_ubyte', 1),
    ('ECL_ChecklistComplete', 'c_bool', 10),
    ('reserved', 'c_ubyte', 84),
]

_CT = {"c_bool": c_bool, "c_ubyte": c_ubyte, "c_char": c_char, "c_ushort": c_ushort,
       "c_short": c_short, "c_int": c_int, "c_float": c_float, "c_uint": c_uint}


class Data(Structure):
    # Natural (MSVC default) alignment, as the SDK header has no #pragma pack.
    _fields_ = [(n, _CT[t] * c if c > 1 else _CT[t]) for n, t, c in FIELDS]


def _val(v):
    if isinstance(v, (bytes, bytearray)):
        return v.split(b"\x00", 1)[0].decode("latin-1")
    if hasattr(v, "_length_"):
        return [_val(x) for x in v]
    if isinstance(v, float):
        return round(v, 3)
    return v


def data_dict(raw):
    s = Data.from_buffer_copy(raw[:sizeof(Data)])
    return {n: _val(getattr(s, n)) for n, _t, _c in FIELDS if n != "reserved"}


# --- CDU screen -> rows in the Fenix MCDU text style the board already draws ----------------
# Fenix rows carry lowercase codes before a run of text: s = small font, l = large,
# and the colour letters w c g m a y b. Real MCDU text is all capitals, so the codes are safe.
_COLOUR = {0: "w", 1: "c", 2: "g", 3: "m", 4: "a", 5: "a"}     # PMDG red has no Fenix letter: amber
_SYMBOL = {0xA1: "<", 0xA2: ">", 0xB0: "°", 0xEA: "□"}


def _char(code):
    if code in _SYMBOL:
        return _SYMBOL[code]
    if 32 <= code < 127:
        ch = chr(code)
        return ch.upper() if ch.islower() else ch     # keep the code letters unambiguous
    if code == 0:
        return " "
    return chr(code) if code >= 0xA0 else " "


def cdu_rows(raw):
    """raw CDU screen -> (powered, [14 rows]) with s/l and colour codes where they change."""
    powered = bool(raw[CDU_SIZE - 1]) if len(raw) >= CDU_SIZE else False
    rows = []
    for r in range(CDU_ROWS):
        out, size, col = [], None, None
        for c in range(CDU_COLUMNS):
            i = (c * CDU_ROWS + r) * 3
            sym, colour, flags = raw[i], raw[i + 1], raw[i + 2]
            ch = _char(sym)
            if ch != " ":
                s = "s" if flags & 0x01 else "l"
                k = _COLOUR.get(colour, "w")
                if s != size:
                    out.append(s); size = s
                if k != col:
                    out.append(k); col = k
            out.append(ch)
        rows.append("".join(out).rstrip())
    return powered, rows


def cdu_title(rows):
    import re
    for r in rows[:2]:
        s = re.sub(r"\s+", " ", re.sub(r"[a-z]", "", r)).strip()
        if len(s) >= 2:
            return s[:30]
    return ""


# --- SimConnect (own connection, ctypes) -----------------------------------------------------
class _Recv(Structure):
    _fields_ = [("dwSize", wintypes.DWORD), ("dwVersion", wintypes.DWORD), ("dwID", wintypes.DWORD)]


class Reader:
    """Background reader. latest() -> dict or None; cdu(unit) -> (powered, rows) or None."""

    def __init__(self, dll_path, cdus=(0, 1)):
        self.dll_path = dll_path
        self.cdus = tuple(cdus)
        self._lock = threading.Lock()
        self._data = None
        self._data_at = 0.0
        self._cdu = {}
        self.error = None
        self.exceptions = []
        self.connected = False

    def latest(self, max_age=10.0):
        with self._lock:
            if self._data is None or time.monotonic() - self._data_at > max_age:
                return None
            return self._data

    def cdu(self, unit):
        with self._lock:
            return self._cdu.get(unit)

    def start(self):
        threading.Thread(target=self._run, daemon=True).start()
        return self

    def _run(self):
        while True:
            try:
                self._session()
            except Exception as e:                       # sim gone / not answering: retry later
                self.error = f"{type(e).__name__}: {e}"
            self.connected = False
            time.sleep(5)

    def _session(self):
        dll = ctypes.WinDLL(self.dll_path)
        h = c_void_p()
        hr = dll.SimConnect_Open(byref(h), b"OFP Tower PMDG reader", None, 0, None, 0)
        if hr != 0:
            raise OSError(f"SimConnect_Open failed 0x{hr & 0xFFFFFFFF:08X}")
        try:
            self.connected = True
            dll.SimConnect_MapClientDataNameToID(h, DATA_NAME, DATA_ID)
            dll.SimConnect_AddToClientDataDefinition(h, DATA_DEF, 0, sizeof(Data), c_float(0), 0xFFFFFFFF)
            dll.SimConnect_RequestClientData(h, DATA_ID, REQ_DATA, DATA_DEF, PERIOD_ON_SET, FLAG_CHANGED, 0, 0, 0)
            for u in self.cdus:
                dll.SimConnect_MapClientDataNameToID(h, CDU_NAMES[u], CDU_IDS[u])
                dll.SimConnect_AddToClientDataDefinition(h, CDU_DEFS[u], 0, CDU_SIZE, c_float(0), 0xFFFFFFFF)
                dll.SimConnect_RequestClientData(h, CDU_IDS[u], REQ_CDU[u], CDU_DEFS[u], PERIOD_SECOND,
                                                 FLAG_CHANGED, 0, 0, 0)
            p = POINTER(_Recv)()
            n = wintypes.DWORD()
            subscribed = time.monotonic()
            while True:
                hr = dll.SimConnect_GetNextDispatch(h, byref(p), byref(n))
                if hr != 0:
                    if self._data is None and time.monotonic() - subscribed > RESUBSCRIBE_S:
                        return      # nothing yet (sharing off / aircraft reloading): subscribe afresh
                    time.sleep(0.05)
                    continue
                rid = p.contents.dwID
                base = ctypes.cast(p, c_void_p).value
                if rid == RECV_QUIT:
                    return
                if rid == RECV_EXCEPTION:
                    exc = ctypes.cast(base + 12, POINTER(wintypes.DWORD * 3)).contents
                    self.exceptions.append(tuple(exc))
                    continue
                if rid != RECV_CLIENT_DATA:
                    continue
                req = ctypes.cast(base + 12, POINTER(wintypes.DWORD)).contents.value
                size = n.value - CLIENT_DATA_HEADER
                raw = ctypes.string_at(base + CLIENT_DATA_HEADER, max(0, size))
                if req == REQ_DATA and len(raw) >= sizeof(Data):
                    d = data_dict(raw)
                    with self._lock:
                        self._data, self._data_at = d, time.monotonic()
                elif req in REQ_CDU and len(raw) >= CDU_SIZE:
                    u = REQ_CDU.index(req)
                    scr = cdu_rows(raw)
                    with self._lock:
                        self._cdu[u] = scr
        finally:
            try:
                dll.SimConnect_Close(h)
            except Exception:
                pass


# --- Mapping to OFP Tower's record fields ----------------------------------------------------
OVERRIDES = ["parkBrake", "seatbelts", "noSmoking", "emerExitLt", "beacon", "doors"]
_SIGN = {0: "off", 1: "auto", 2: "on"}
_EMER = {0: "off", 1: "arm", 2: "on"}
DOOR_ORDER = (0, 1, 2, 3)          # entry 1L, 1R, 2L, 2R -> "doors" (percent open, like EXIT OPEN)
THRUST_MODE = ["TO", "TO 1", "TO 2", "TO B", "CLB", "CLB 1", "CLB 2", "CRZ", "CON", "G/A",
               "D-TO", "D-TO 1", "D-TO 2", "A-TO", "A-TO 1", "A-TO 2", "A-TO B"]
FLAPS = [0, 1, 5, 15, 20, 25, 30]
LB_TO_KG = 0.45359237


def _door_pct(state):
    return {0: 100.0, 1: 0.0, 2: 0.0, 3: 50.0, 4: 50.0}.get(state)


def signs_on(selector, d, press_alt):
    """777 seatbelt / no smoking sign as the cabin sees it. AUTO: on with gear or flaps out, or
    below 10,300 ft."""
    if selector == 2:
        return True
    if selector == 0:
        return False
    if d.get("GEAR_Lever") == 1 or (d.get("FCTL_Flaps_Lever") or 0) > 0:
        return True
    return press_alt is not None and press_alt < 10300


def apply(rec, d):
    """Overwrite the cockpit fields of an OFP Tower sample with the 777's own values."""
    press = rec.get("pressAlt")
    rec["parkBrake"] = bool(d["BRAKES_ParkingBrakeLeverOn"])
    rec["seatbelts"] = signs_on(d["SIGNS_SeatBeltsSelector"], d, press)
    rec["noSmoking"] = _SIGN.get(d["SIGNS_NoSmokingSelector"])
    rec["emerExitLt"] = _EMER.get(d["LTS_EmerLightsSelector"])
    rec["beacon"] = bool(d["LTS_Beacon_Sw_ON"])
    rec["doors"] = [_door_pct(d["DOOR_state"][i]) for i in DOOR_ORDER]
    mode = d["FMC_ThrustLimitMode"]
    flaps = d["FCTL_Flaps_Lever"]
    rec["pmdg"] = {
        "flt": d["FMC_flightNumber"] or None,
        "crzFt": d["FMC_CruiseAlt"] or None,
        "v1": d["FMC_V1"] or None, "vr": d["FMC_VR"] or None, "v2": d["FMC_V2"] or None,
        "toFlaps": d["FMC_TakeoffFlaps"] or None,
        "vref": d["FMC_LandingVREF"] or None, "ldgFlaps": d["FMC_LandingFlaps"] or None,
        "thrLim": THRUST_MODE[mode] if mode < len(THRUST_MODE) else None,
        "todNm": round(d["FMC_DistanceToTOD"], 1) if d["FMC_DistanceToTOD"] >= 0 else None,
        "destNm": round(d["FMC_DistanceToDest"], 1) if d["FMC_DistanceToDest"] >= 0 else None,
        "perfDone": bool(d["FMC_PerfInputComplete"]),
        "flaps": FLAPS[flaps] if flaps < len(FLAPS) else None,
        "gearDown": d["GEAR_Lever"] == 1,
        "speedbrake": d["FCTL_Speedbrake_Lever"],
        "autobrake": d["BRAKES_AutobrakeSelector"],
        "ap": any(d["MCP_annunAP"]), "at": bool(d["MCP_annunAT"]),
        "lnav": bool(d["MCP_annunLNAV"]), "vnav": bool(d["MCP_annunVNAV"]),
        "mcpAlt": d["MCP_Altitude"], "mcpHdg": d["MCP_Heading"],
        "mcpSpd": None if d["MCP_IASBlank"] else round(d["MCP_IASMach"], 3),
        "apu": bool(d["APURunning"]), "chocks": bool(d["WheelChocksSet"]),
        "fuelKg": round((d["FUEL_QtyLeft"] + d["FUEL_QtyCenter"] + d["FUEL_QtyRight"]
                         + d["FUEL_QtyAux"]) * LB_TO_KG),
        "lights": {"land": any(d["LTS_LandingLights_Sw_ON"]), "taxi": bool(d["LTS_Taxi_Sw_ON"]),
                   "strobe": bool(d["LTS_Strobe_Sw_ON"]), "nav": bool(d["LTS_NAV_Sw_ON"]),
                   "logo": bool(d["LTS_Logo_Sw_ON"]), "wing": bool(d["LTS_Wing_Sw_ON"]),
                   "rwyTurnoff": any(d["LTS_RunwayTurnoff_Sw_ON"])},
        "doorsAll": d["DOOR_state"],
    }
    return rec


def start_cdu_thread(reader, out_q, every=2.0, same_page_s=30.0):
    """Changed CDU pages -> the recording's "mcdu" lines (unit 1 = left CDU, 2 = right)."""
    last = {}

    def loop():
        while True:
            now = time.monotonic()
            for u in reader.cdus:
                scr = reader.cdu(u)
                if not scr:
                    continue
                powered, rows = scr
                if not powered or not any(r.strip() for r in rows):
                    continue
                key = "\n".join(rows)
                title = cdu_title(rows)
                prev = last.get(u)
                if prev and (prev[1] == key or (prev[0] == title and now - prev[2] < same_page_s)):
                    continue
                last[u] = (title, key, now)
                try:
                    out_q.put_nowait({"type": "mcdu", "t": int(time.time() * 1000), "unit": u + 1,
                                      "title": title, "text": [r for r in rows if r.strip()],
                                      "rows": rows, "src": "pmdg777"})
                except Exception:
                    pass
            time.sleep(every)

    threading.Thread(target=loop, daemon=True).start()


if __name__ == "__main__":
    # Standalone check: python pmdg777.py [dll]  -> prints what the 777 is sharing.
    dll = sys.argv[1] if len(sys.argv) > 1 else r"C:\Program Files (x86)\MSFSAddonsLinker\Simconnect_2024\SimConnect.dll"
    print("Data struct size:", sizeof(Data))
    r = Reader(dll).start()
    for _ in range(20):
        time.sleep(1)
        if r.latest() and all(r.cdu(u) for u in r.cdus):
            break
    print("connected:", r.connected, "error:", r.error, "exceptions:", r.exceptions)
    d = r.latest()
    if d is None:
        print("No 777 data: is EnableDataBroadcast=1 set and the aircraft reloaded since?")
    else:
        rec = apply({"pressAlt": None}, d)
        print({k: rec[k] for k in ("parkBrake", "seatbelts", "noSmoking", "emerExitLt", "beacon", "doors")})
        print(rec["pmdg"])
    for u in r.cdus:
        s = r.cdu(u)
        print(f"--- CDU {u}:", "no data" if not s else ("powered" if s[0] else "unpowered"))
        if s:
            for row in s[1]:
                print("|" + row)
