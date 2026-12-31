import type { BranchSyllabusTemplate } from '../../types.js';
import { GENERAL_APTITUDE_SUBJECT } from './ga.js';

export const ME_SYLLABUS: BranchSyllabusTemplate = {
  code: 'ME',
  name: 'Mechanical Engineering',
  shortName: 'ME',
  description: 'Official GATE ME syllabus covering Math, Applied Mechanics, Thermal, and Manufacturing.',
  hasOfficialGoPdfs: false,
  subjects: [
    GENERAL_APTITUDE_SUBJECT,
    {
      id: 'br-me-em',
      code: 'EM',
      name: 'Engineering Mathematics',
      accent: 'amber',
      chapters: [
        { title: 'Linear Algebra', topics: ['Matrix algebra', 'Linear equations', 'Eigenvalues and eigenvectors'] },
        { title: 'Calculus', topics: ['Single and multivariable calculus', 'Fourier series', 'Vector calculus theorems'] },
        { title: 'Differential Equations and Complex Variables', topics: ['ODEs, Laplace transforms, PDEs', 'Analytic functions, Taylor/Laurent series'] },
        { title: 'Probability and Numerical Methods', topics: ['Binomial, Poisson, Normal distributions', 'Trapezoidal, Simpson and ODE step methods'] },
      ],
    },
    {
      id: 'br-me-engm',
      code: 'ENGM',
      name: 'Engineering Mechanics',
      accent: 'cobalt',
      chapters: [
        { title: 'Statics and Friction', topics: ['Free-body diagrams', 'Trusses and frames', 'Friction, belts, brakes, virtual work'] },
        { title: 'Dynamics', topics: ['Kinematics and kinetics of rigid bodies', 'Impulse-momentum and energy', 'Lagrange equation'] },
      ],
    },
    {
      id: 'br-me-som',
      code: 'SOM',
      name: 'Mechanics of Materials',
      accent: 'olive',
      aliases: ['Strength of Materials', 'Solid Mechanics'],
      chapters: [
        { title: 'Stress, Strain and Mohr Circle', topics: ['Elastic constants', 'Mohr circle', 'Thin cylinders', 'Thermal stresses'] },
        { title: 'Beams, Torsion and Columns', topics: ['SFD and BMD', 'Bending and shear stresses', 'Deflection of beams', 'Torsion and Euler columns'] },
      ],
    },
    {
      id: 'br-me-tom',
      code: 'TOM',
      name: 'Theory of Machines and Vibrations',
      accent: 'red',
      aliases: ['Theory of Machines', 'Vibrations'],
      chapters: [
        { title: 'Mechanisms, Gears and Balancing', topics: ['Planar mechanisms', 'Cams, gears and gear trains', 'Flywheels, governors, balancing, gyroscopes'] },
        { title: 'Vibrations', topics: ['SDOF free and forced vibrations', 'Damping, resonance, critical speed'] },
      ],
    },
    {
      id: 'br-me-md',
      code: 'MD',
      name: 'Machine Design',
      accent: 'amber',
      chapters: [
        { title: 'Static and Fatigue Design', topics: ['Failure theories', 'S-N diagram', 'Joints, shafts, bearings, brakes, clutches, springs'] },
      ],
    },
    {
      id: 'br-me-fm',
      code: 'FM',
      name: 'Fluid Mechanics',
      accent: 'cobalt',
      chapters: [
        { title: 'Statics and Kinematics', topics: ['Fluid properties', 'Buoyancy and stability', 'Control volume and Bernoulli equation'] },
        { title: 'Viscous and Pipe Flow', topics: ['Dimensional analysis', 'Boundary layer', 'Turbulent flow and head losses', 'Compressible flow basics'] },
      ],
    },
    {
      id: 'br-me-ht',
      code: 'HT',
      name: 'Heat Transfer',
      accent: 'olive',
      chapters: [
        { title: 'Conduction, Convection and Radiation', topics: ['Steady/unsteady conduction and fins', 'Forced and free convection', 'Radiation networks'] },
        { title: 'Heat Exchangers', topics: ['LMTD and NTU methods', 'Boiling and condensation'] },
      ],
    },
    {
      id: 'br-me-td',
      code: 'TD',
      name: 'Thermodynamics and Applications',
      accent: 'red',
      aliases: ['Thermodynamics', 'Thermal Engineering'],
      chapters: [
        { title: 'Laws and Cycles', topics: ['1st and 2nd laws, entropy, availability', 'Rankine, Brayton, Otto, Diesel, Dual cycles'] },
        { title: 'RAC, IC Engines and Turbomachinery', topics: ['VCR and psychrometry', 'SI/CI engines', 'Turbines and compressors'] },
      ],
    },
    {
      id: 'br-me-mfg',
      code: 'MFG',
      name: 'Materials and Manufacturing',
      accent: 'amber',
      aliases: ['Production Engineering', 'Manufacturing'],
      chapters: [
        { title: 'Engineering Materials', topics: ['Crystal structures, phase diagrams, heat treatment'] },
        { title: 'Casting, Forming and Joining', topics: ['Gating, risers, defects', 'Forging, rolling, extrusion, sheet metal', 'Welding processes'] },
        { title: 'Machining, Metrology and CIM', topics: ['Tool life and economics', 'Non-traditional machining', 'Limits, fits, tolerances, CAD/CAM'] },
      ],
    },
    {
      id: 'br-me-ie',
      code: 'IE',
      name: 'Industrial Engineering',
      accent: 'cobalt',
      aliases: ['Operations Research', 'Industrial'],
      chapters: [
        { title: 'PPC and Operations Research', topics: ['Forecasting, scheduling, MRP/ERP', 'Simplex, transportation, assignment', 'Queuing and EOQ inventory'] },
      ],
    },
  ],
};

export const CE_SYLLABUS: BranchSyllabusTemplate = {
  code: 'CE',
  name: 'Civil Engineering',
  shortName: 'CE',
  description: 'Official GATE CE syllabus across Structural, Geotechnical, Water, Environmental, Transportation, and Geomatics.',
  hasOfficialGoPdfs: false,
  subjects: [
    GENERAL_APTITUDE_SUBJECT,
    {
      id: 'br-ce-em',
      code: 'EM',
      name: 'Engineering Mathematics',
      accent: 'amber',
      chapters: [
        { title: 'Linear Algebra and Calculus', topics: ['Matrices, eigenvalues', 'Partial derivatives, vector identities, multiple integrals'] },
        { title: 'ODE, PDE and Numerical Methods', topics: ['Linear ODEs, 1D wave/heat/Laplace PDEs', 'Trapezoidal, Simpson, Newton-Raphson'] },
        { title: 'Probability and Statistics', topics: ['Conditional probability', 'Normal and Poisson distributions', 'Linear regression'] },
      ],
    },
    {
      id: 'br-ce-str',
      code: 'STR',
      name: 'Structural Engineering',
      accent: 'cobalt',
      chapters: [
        { title: 'Engineering Mechanics and Solid Mechanics', topics: ['Equilibrium, trusses, friction', 'Bending, shear, torsion, Mohr circle, columns'] },
        { title: 'Structural Analysis', topics: ['Indeterminate structures, trusses, arches', 'Slope deflection, moment distribution, ILD'] },
        { title: 'Concrete and Steel Structures', topics: ['LSM beams, slabs, columns, prestressed concrete', 'Tension/compression members, connections, plastic analysis'] },
      ],
    },
    {
      id: 'br-ce-geo',
      code: 'GEO',
      name: 'Geotechnical Engineering',
      accent: 'olive',
      chapters: [
        { title: 'Soil Mechanics', topics: ['Phase relations and classification', 'Permeability, seepage, effective stress', 'Compaction, consolidation, shear strength'] },
        { title: 'Foundation Engineering', topics: ['Site investigation, SPT/CPT', 'Earth pressure theories', 'Slope stability and shallow/deep foundations'] },
      ],
    },
    {
      id: 'br-ce-wre',
      code: 'WRE',
      name: 'Water Resources Engineering',
      accent: 'red',
      aliases: ['Fluid Mechanics', 'Hydrology', 'Irrigation'],
      chapters: [
        { title: 'Fluid Mechanics and Hydraulics', topics: ['Pipe flow, boundary layer', 'Specific energy, critical flow, hydraulic jump, GVF'] },
        { title: 'Hydrology and Irrigation', topics: ['Unit hydrograph, flood routing, Darcy law', 'Duty, delta, gravity dams, canals, weirs'] },
      ],
    },
    {
      id: 'br-ce-env',
      code: 'ENV',
      name: 'Environmental Engineering',
      accent: 'amber',
      chapters: [
        { title: 'Water and Wastewater Treatment', topics: ['Quality standards, BOD/COD', 'Drinking water treatment', 'Activated sludge, trickling filter, sludge disposal'] },
        { title: 'Air, Solid Waste and Noise', topics: ['Pollutants, plume behavior, precipitators', 'Municipal solid waste and landfills', 'Noise metrics and control'] },
      ],
    },
    {
      id: 'br-ce-tr',
      code: 'TR',
      name: 'Transportation Engineering',
      accent: 'cobalt',
      chapters: [
        { title: 'Highway Engineering', topics: ['Geometric design, SSD/OSD, superelevation', 'Materials and flexible/rigid pavement design'] },
        { title: 'Traffic, Railway and Airport', topics: ['Traffic flow and signals', 'Cant and curves', 'Runway length and taxiways'] },
      ],
    },
    {
      id: 'br-ce-geom',
      code: 'GEOM',
      name: 'Geomatics Engineering',
      accent: 'olive',
      aliases: ['Surveying'],
      chapters: [
        { title: 'Surveying and Remote Sensing', topics: ['Levelling, traversing, triangulation, total station', 'Horizontal and vertical curves', 'Photogrammetry, remote sensing and GIS'] },
      ],
    },
  ],
};

export const IN_SYLLABUS: BranchSyllabusTemplate = {
  code: 'IN',
  name: 'Instrumentation Engineering',
  shortName: 'IN',
  description: 'Official GATE IN syllabus across Circuits, Signals, Control, Analog/Digital, Measurements, Sensors, and Optical.',
  hasOfficialGoPdfs: true,
  subjects: [
    GENERAL_APTITUDE_SUBJECT,
    {
      id: 'br-in-em',
      code: 'EM',
      name: 'Engineering Mathematics',
      accent: 'amber',
      chapters: [
        { title: 'Linear Algebra, Calculus and DE', topics: ['Matrices, rank, eigenvalues', 'Multiple integrals, vector theorems', 'ODEs and PDEs'] },
        { title: 'Complex Variables, Prob & Numerical', topics: ['Analytic functions, residue theorem', 'Normal/Poisson/Binomial distributions', 'Integration and regression'] },
      ],
    },
    {
      id: 'br-in-emag',
      code: 'EMAG',
      name: 'Electricity and Magnetism',
      accent: 'cobalt',
      chapters: [
        { title: 'Fields and Magnetic Circuits', topics: ['Coulomb, Gauss, Biot-Savart, Ampere, Faraday laws', 'Capacitance, inductance, reluctance'] },
      ],
    },
    {
      id: 'br-in-ecm',
      code: 'ECM',
      name: 'Electrical Circuits and Machines',
      accent: 'olive',
      chapters: [
        { title: 'Electrical Circuits', topics: ['KCL/KVL, network theorems, transients, phasors', 'Resonance, filters, two-port networks'] },
        { title: 'Electrical Machines', topics: ['1-phase transformers', '3-phase induction motors'] },
      ],
    },
    {
      id: 'br-in-ss',
      code: 'SS',
      name: 'Signals and Systems',
      accent: 'red',
      chapters: [
        { title: 'Continuous and Discrete LTI Systems', topics: ['Laplace, Fourier, Z-transform', 'Convolution, correlation, DFT/FFT, FIR/IIR'] },
      ],
    },
    {
      id: 'br-in-cs',
      code: 'CS',
      name: 'Control Systems',
      accent: 'amber',
      chapters: [
        { title: 'Classical and State-Space Control', topics: ['SFG, transient/steady-state', 'Routh, root locus, Bode, Nyquist', 'Compensators and state-space'] },
      ],
    },
    {
      id: 'br-in-ae',
      code: 'ANLG',
      name: 'Analog Electronics',
      accent: 'cobalt',
      chapters: [
        { title: 'Devices and Op-Amps', topics: ['Diodes, BJT, MOSFET', 'Instrumentation amplifiers, active filters, oscillators'] },
      ],
    },
    {
      id: 'br-in-de',
      code: 'DIGI',
      name: 'Digital Electronics',
      accent: 'olive',
      chapters: [
        { title: 'Logic, Converters and Microprocessors', topics: ['Boolean algebra, combinational/sequential circuits', 'ADCs/DACs', '8085/8051 basics'] },
      ],
    },
    {
      id: 'br-in-meas',
      code: 'MEAS',
      name: 'Measurements',
      accent: 'red',
      chapters: [
        { title: 'Error Analysis, Bridges and DAQ', topics: ['Standards, calibration, uncertainty', 'R/L/C bridges, DVM, oscilloscope', 'Signal conditioning and DAQ'] },
      ],
    },
    {
      id: 'br-in-sens',
      code: 'SENS',
      name: 'Sensors and Industrial Instrumentation',
      accent: 'amber',
      chapters: [
        { title: 'Sensors and Process Measurement', topics: ['Resistive, capacitive, inductive, piezoelectric, Hall', 'Pressure, flow, level, temperature, control valves'] },
      ],
    },
    {
      id: 'br-in-opt',
      code: 'OPT',
      name: 'Communication and Optical Instrumentation',
      accent: 'cobalt',
      chapters: [
        { title: 'Communications and Optics', topics: ['AM, FM, PCM, ASK/PSK/FSK', 'LED, laser, photodiodes, interferometers, fiber sensors'] },
      ],
    },
  ],
};

export const CH_SYLLABUS: BranchSyllabusTemplate = {
  code: 'CH',
  name: 'Chemical Engineering',
  shortName: 'CH',
  description: 'Official GATE CH syllabus across Process Calculations, Thermodynamics, Fluid/Mech Ops, Heat/Mass Transfer, CRE, Control, and Technology.',
  hasOfficialGoPdfs: true,
  subjects: [
    GENERAL_APTITUDE_SUBJECT,
    {
      id: 'br-ch-em',
      code: 'EM',
      name: 'Engineering Mathematics',
      accent: 'amber',
      chapters: [
        { title: 'Linear Algebra, Calculus and DE', topics: ['Matrices, eigenvalues', 'Single/multivariable calculus and vector theorems', 'ODEs, Laplace, 1D PDEs'] },
        { title: 'Complex, Probability and Numerical', topics: ['Complex numbers', 'Poisson, Normal, Binomial, regression', 'Trapezoidal, Simpson, ODE solvers'] },
      ],
    },
    {
      id: 'br-ch-pct',
      code: 'PCT',
      name: 'Process Calculations and Thermodynamics',
      accent: 'cobalt',
      chapters: [
        { title: 'Process Calculations', topics: ['Mass and energy balances', 'Recycle, bypass, purge, DOF'] },
        { title: 'Thermodynamics', topics: ['1st/2nd laws, EOS, residual properties', 'Fugacity, activity, VLE and reaction equilibria'] },
      ],
    },
    {
      id: 'br-ch-fmmo',
      code: 'FMMO',
      name: 'Fluid Mechanics and Mechanical Operations',
      accent: 'olive',
      chapters: [
        { title: 'Fluid Mechanics', topics: ['Fluid statics, friction factor, pumps, flow meters', 'Boundary layer, drag, turbulent flow'] },
        { title: 'Mechanical Operations', topics: ['Size reduction, screening, sedimentation', 'Filtration, fluidization, mixing'] },
      ],
    },
    {
      id: 'br-ch-ht',
      code: 'HT',
      name: 'Heat Transfer',
      accent: 'red',
      chapters: [
        { title: 'Modes and Heat Exchangers', topics: ['Conduction, convection, radiation', 'LMTD/NTU, boiling, condensation, evaporation'] },
      ],
    },
    {
      id: 'br-ch-mt',
      code: 'MT',
      name: 'Mass Transfer',
      accent: 'amber',
      chapters: [
        { title: 'Diffusion and Unit Operations', topics: ['Fick laws and mass transfer coefficients', 'Distillation, absorption, extraction, drying, adsorption, membranes'] },
      ],
    },
    {
      id: 'br-ch-cre',
      code: 'CRE',
      name: 'Chemical Reaction Engineering',
      accent: 'cobalt',
      chapters: [
        { title: 'Kinetics and Reactors', topics: ['Homogeneous kinetics', 'Batch, CSTR, PFR', 'RTD and non-ideal reactors', 'Catalysis and pore diffusion'] },
      ],
    },
    {
      id: 'br-ch-ipc',
      code: 'IPC',
      name: 'Instrumentation and Process Control',
      accent: 'olive',
      chapters: [
        { title: 'Control Dynamics', topics: ['1st/2nd order systems', 'PID controllers and tuning', 'Bode, Nyquist, stability'] },
      ],
    },
    {
      id: 'br-ch-pde',
      code: 'PDE',
      name: 'Plant Design and Economics',
      accent: 'red',
      chapters: [
        { title: 'Economics and Optimization', topics: ['Time value of money, depreciation, cost estimation', 'Payback, ROI, NPV, IRR, sizing'] },
      ],
    },
    {
      id: 'br-ch-ct',
      code: 'CT',
      name: 'Chemical Technology',
      accent: 'amber',
      chapters: [
        { title: 'Industrial Processes', topics: ['Inorganic acids, fertilizers, chlor-alkali', 'Pulp, paper, sugar, soaps', 'Petroleum refining, petrochemicals, polymers'] },
      ],
    },
  ],
};
