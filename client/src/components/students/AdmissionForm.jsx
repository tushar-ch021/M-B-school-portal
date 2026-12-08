import React, { useState, useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { admissionSchema } from '../../utils/validators';
import PhotoCapture from './PhotoCapture';
import studentService from '../../services/studentService';
import { getLocalDateString } from '../../utils/themeConstants';
import { ArrowRight, Save, ShieldAlert, Sparkles, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import toast from 'react-hot-toast';

const SERIAL_PLACEHOLDERS = new Set(['MBPS-2', 'MBPS-', 'MBPS']);

const AdmissionForm = ({ onSubmit, initialData = null, isSubmitting = false }) => {
  const [selectedPhoto, setSelectedPhoto] = useState({ file: null, base64: null });
  const [usesTransportState, setUsesTransportState] = useState(false);
  const [serialStatus, setSerialStatus] = useState({
    checking: false,
    available: false,
    error: null,
    existingStudent: null
  });
  const [isGeneratingSerial, setIsGeneratingSerial] = useState(false);
  const [lastUsedStudent, setLastUsedStudent] = useState(null);

  // Format initial values if in edit mode (transforming Dates/Bools for inputs)
  const getInitialValues = () => {
    if (!initialData) {
      const year = new Date().getFullYear();
      return {
        serialNo: 'MBPS-2',
        firstName: '',
        lastName: '',
        dob: '',
        gender: 'Male',
        bloodGroup: '',
        class: '1st',
        section: 'A',
        rollNo: '',
        academicYear: `${year}-${year + 1}`,
        admissionDate: getLocalDateString(),
        fatherName: '',
        fatherOccupation: '',
        fatherPhone: '',
        motherName: '',
        motherOccupation: '',
        motherPhone: '',
        guardianName: '',
        address: { current: '', city: '', state: '', pincode: '' },
        contactNo: '',
        category: 'General',
        previousSchool: { name: '', tcNo: '' },
        usesTransport: false,
        transportRoute: '',
        apaarId: '',
        aadharNo: '',
        panNumber: '',
        nationality: 'Indian',
        fatherQualification: '',
        motherQualification: '',
        officeAddress: '',
        email: '',
        siblings: {
          brother: { name: '', class: '', school: '' },
          sister: { name: '', class: '', school: '' }
        }
      };
    }

    return {
      serialNo: initialData.serialNo || 'MBPS-2',
      firstName: initialData.firstName || '',
      lastName: initialData.lastName || '',
      dob: initialData.dob ? new Date(initialData.dob).toISOString().split('T')[0] : '',
      gender: initialData.gender || 'Male',
      bloodGroup: initialData.bloodGroup || '',
      class: initialData.class || '1st',
      section: initialData.section || 'A',
      rollNo: initialData.rollNo || '',
      academicYear: initialData.academicYear || '',
      admissionDate: initialData.admissionDate ? new Date(initialData.admissionDate).toISOString().split('T')[0] : '',
      fatherName: initialData.fatherName || '',
      fatherOccupation: initialData.fatherOccupation || '',
      fatherPhone: initialData.fatherPhone || '',
      motherName: initialData.motherName || '',
      motherOccupation: initialData.motherOccupation || '',
      motherPhone: initialData.motherPhone || '',
      guardianName: initialData.guardianName || '',
      address: {
        current: initialData.address?.current || '',
        city: initialData.address?.city || '',
        state: initialData.address?.state || '',
        pincode: initialData.address?.pincode || ''
      },
      contactNo: initialData.contactNo || '',
      category: initialData.category || 'General',
      previousSchool: {
        name: initialData.previousSchool?.name || '',
        tcNo: initialData.previousSchool?.tcNo || ''
      },
      usesTransport: !!initialData.usesTransport,
      transportRoute: initialData.transportRoute || '',
      apaarId: initialData.apaarId || '',
      aadharNo: initialData.aadharNo || '',
      panNumber: initialData.panNumber || '',
      nationality: initialData.nationality || 'Indian',
      fatherQualification: initialData.fatherQualification || '',
      motherQualification: initialData.motherQualification || '',
      officeAddress: initialData.officeAddress || '',
      email: initialData.email || '',
      siblings: {
        brother: {
          name: initialData.siblings?.brother?.name || '',
          class: initialData.siblings?.brother?.class || '',
          school: initialData.siblings?.brother?.school || ''
        },
        sister: {
          name: initialData.siblings?.sister?.name || '',
          class: initialData.siblings?.sister?.class || '',
          school: initialData.siblings?.sister?.school || ''
        }
      }
    };
  };

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    setError,
    clearErrors,
    formState: { errors }
  } = useForm({
    resolver: zodResolver(admissionSchema),
    defaultValues: getInitialValues()
  });

  // Watch usesTransport input to toggle route input
  const watchedUsesTransport = watch('usesTransport');
  const watchedSerialNo = watch('serialNo');
  const watchedAcademicYear = watch('academicYear');

  // Fetch the last registered student serial number info on mount
  useEffect(() => {
    let isMounted = true;
    studentService.getLastSerialNo()
      .then(res => {
        if (isMounted && res?.lastStudent) {
          setLastUsedStudent(res.lastStudent);
        }
      })
      .catch(() => {});
    return () => { isMounted = false; };
  }, []);

  useEffect(() => {
    setUsesTransportState(watchedUsesTransport);
    if (!watchedUsesTransport) {
      setValue('transportRoute', '');
    }
  }, [watchedUsesTransport, setValue]);

  // Real-time debounce validation for serial number uniqueness
  useEffect(() => {
    if (!watchedSerialNo || !watchedSerialNo.trim()) {
      setSerialStatus({ checking: false, available: false, error: null, existingStudent: null });
      return;
    }

    const trimmed = watchedSerialNo.trim();

    // In edit mode: if serial matches current student's existing serial, treat as valid/unchanged
    if (initialData && initialData.serialNo && initialData.serialNo.trim().toUpperCase() === trimmed.toUpperCase()) {
      setSerialStatus({ checking: false, available: true, error: null, existingStudent: null });
      clearErrors('serialNo');
      return;
    }

    // If it's just the prefix stub "MBPS-2" or shorter and not yet a full serial, don't show duplicate error
    if (SERIAL_PLACEHOLDERS.has(trimmed)) {
      setSerialStatus({ checking: false, available: false, error: null, existingStudent: null });
      return;
    }

    setSerialStatus((prev) => ({ ...prev, checking: true, error: null }));

    const timer = setTimeout(async () => {
      try {
        const res = await studentService.checkSerialNo(trimmed, initialData?._id);
        if (res.exists) {
          const studentInfo = res.student ? ` (${res.student.firstName} ${res.student.lastName}, Class ${res.student.class})` : '';
          const errorMsg = `Serial number "${trimmed}" already exists${studentInfo}`;
          setSerialStatus({
            checking: false,
            available: false,
            error: errorMsg,
            existingStudent: res.student || null
          });
          setError('serialNo', { type: 'manual', message: 'Serial number already exists' });
        } else {
          setSerialStatus({
            checking: false,
            available: true,
            error: null,
            existingStudent: null
          });
          clearErrors('serialNo');
        }
      } catch (err) {
        setSerialStatus((prev) => ({ ...prev, checking: false }));
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [watchedSerialNo, initialData, setError, clearErrors]);

  const handleGenerateSerial = async () => {
    setIsGeneratingSerial(true);
    try {
      const year = watchedAcademicYear || `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`;
      const res = await studentService.generateSerialNo(year);
      if (res?.serialNo) {
        setValue('serialNo', res.serialNo, { shouldValidate: true, shouldDirty: true });
        setSerialStatus({ checking: false, available: true, error: null, existingStudent: null });
        clearErrors('serialNo');
        toast.success(`Generated Serial No: ${res.serialNo}`);
      }
    } catch (err) {
      toast.error('Failed to generate serial number');
    } finally {
      setIsGeneratingSerial(false);
    }
  };

  const handlePhotoSelect = (photoData) => {
    setSelectedPhoto(photoData);
  };

  const onFormSubmit = (data) => {
    const trimmedSerial = (data.serialNo || '').trim();
    const isUnchangedExistingSerial =
      initialData?.serialNo && initialData.serialNo.trim().toUpperCase() === trimmedSerial.toUpperCase();
    if (!isUnchangedExistingSerial && SERIAL_PLACEHOLDERS.has(trimmedSerial)) {
      setError('serialNo', {
        type: 'manual',
        message: 'Please enter a complete serial number or click Generate'
      });
      toast.error('Please enter a complete serial number or click Generate.');
      return;
    }

    // Prevent submit if serial number already exists or is being checked
    if (serialStatus.error) {
      toast.error('Serial number already exists. Please choose a different serial number or click Generate.');
      return;
    }
    if (serialStatus.checking) {
      toast.error('Checking serial number availability, please wait...');
      return;
    }

    // Photo is optional for new and edited admissions
    
    // Construct FormData to support file upload streams
    const formData = new FormData();
    
    Object.keys(data).forEach((key) => {
      if (key === 'address' || key === 'previousSchool' || key === 'siblings') {
        formData.append(key, JSON.stringify(data[key]));
      } else if (key === 'usesTransport') {
        formData.append(key, data[key] ? 'true' : 'false');
      } else {
        formData.append(key, data[key]);
      }
    });

    if (selectedPhoto.file) {
      formData.append('photo', selectedPhoto.file);
    } else if (selectedPhoto.base64) {
      formData.append('photoBase64', selectedPhoto.base64);
    }

    onSubmit(formData);
  };

  return (
    <form onSubmit={handleSubmit(onFormSubmit)} className="space-y-8 no-print">
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {/* Left Columns - Form Inputs */}
        <div className="space-y-8 lg:col-span-2">
          
          {/* Section 1: Student Details */}
          <div className="rounded-card border border-gray-200 bg-white p-6 shadow-flat">
            <h3 className="mb-4 text-sm font-bold text-navy-900 border-b border-gray-100 pb-2 uppercase tracking-wider">
              1. Personal Student Details
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {/* Serial Number Field with Generate Button */}
              <div className="sm:col-span-2 rounded-xl border border-navy-100 bg-navy-50/40 p-3.5">
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-bold text-navy-900">
                    Serial No. (Admission / Scholar No.) <span className="text-red-500">*</span>
                  </label>
                  <span className="text-[11px] text-gray-500">
                    Editable prefix, format: MBPS-YYYY-XXXX or custom
                  </span>
                </div>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <input
                      type="text"
                      {...register('serialNo')}
                      placeholder="e.g. MBPS-2026-0001 or custom"
                      className={`block w-full rounded-lg border bg-white px-3 py-2 text-sm font-medium transition-colors focus:outline-none focus:ring-1 ${
                        serialStatus.error
                          ? 'border-red-500 text-red-900 focus:border-red-500 focus:ring-red-500 bg-red-50/30'
                          : serialStatus.available
                          ? 'border-emerald-500 text-gray-900 focus:border-emerald-500 focus:ring-emerald-500 bg-emerald-50/20'
                          : 'border-gray-300 text-gray-900 focus:border-navy-900 focus:ring-navy-900'
                      }`}
                    />
                    {serialStatus.checking && (
                      <div className="absolute right-3 top-2.5 flex items-center">
                        <Loader2 className="h-4 w-4 animate-spin text-navy-900" />
                      </div>
                    )}
                    {serialStatus.available && !serialStatus.checking && (
                      <div className="absolute right-3 top-2.5 flex items-center text-emerald-600">
                        <CheckCircle2 className="h-4 w-4" />
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleGenerateSerial}
                    disabled={isGeneratingSerial}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-navy-800 transition-all active:scale-[0.98] disabled:opacity-50 shrink-0"
                    title="Auto-generate next unique serial number"
                  >
                    <Sparkles className={`h-4 w-4 ${isGeneratingSerial ? 'animate-spin' : ''}`} />
                    {isGeneratingSerial ? 'Generating...' : 'Generate'}
                  </button>
                </div>

                {/* Dynamic Status Feedback */}
                {serialStatus.error && (
                  <div className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-red-600">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                    <span>{serialStatus.error}</span>
                  </div>
                )}
                {serialStatus.available && !serialStatus.checking && !serialStatus.error && (
                  <div className="mt-1.5 flex items-center gap-1.5 text-xs font-medium text-emerald-600">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                    <span>Serial number is available</span>
                  </div>
                )}
                {errors.serialNo && !serialStatus.error && (
                  <span className="mt-1 block text-xs text-red-500">{errors.serialNo.message}</span>
                )}

                {/* Last Used Serial Number info banner */}
                {lastUsedStudent && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg bg-blue-50/80 border border-blue-200 px-3 py-1.5 text-[11px] text-navy-950 shadow-xs">
                    <span className="font-bold text-navy-900 flex items-center gap-1">
                      <span>📌</span> Last serial number used:
                    </span>
                    <span className="font-mono font-black text-navy-900 bg-white px-1.5 py-0.5 rounded border border-blue-300">
                      {lastUsedStudent.serialNo}
                    </span>
                    <span className="text-blue-300">|</span>
                    <span className="text-gray-700">
                      Student: <strong className="text-navy-950 font-bold">{lastUsedStudent.firstName} {lastUsedStudent.lastName}</strong>
                    </span>
                    <span className="text-blue-300">|</span>
                    <span className="text-gray-700">
                      Class: <strong className="text-navy-950 font-bold">{lastUsedStudent.class}{lastUsedStudent.section ? `-${lastUsedStudent.section}` : ''}</strong>
                    </span>
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700">First Name *</label>
                <input
                  type="text"
                  {...register('firstName')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.firstName && <span className="text-xs text-red-500">{errors.firstName.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Last Name (Optional)</label>
                <input
                  type="text"
                  {...register('lastName')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.lastName && <span className="text-xs text-red-500">{errors.lastName.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Date of Birth *</label>
                <input
                  type="date"
                  {...register('dob')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.dob && <span className="text-xs text-red-500">{errors.dob.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Gender *</label>
                <select
                  {...register('gender')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                >
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </select>
                {errors.gender && <span className="text-xs text-red-500">{errors.gender.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Blood Group</label>
                <input
                  type="text"
                  placeholder="e.g. O+, A-"
                  {...register('bloodGroup')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Category *</label>
                <select
                  {...register('category')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                >
                  <option value="General">General</option>
                  <option value="OBC">OBC</option>
                  <option value="SC">SC</option>
                  <option value="ST">ST</option>
                  <option value="EWS">EWS</option>
                </select>
                {errors.category && <span className="text-xs text-red-500">{errors.category.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Student Contact Number (Optional)</label>
                <input
                  type="text"
                  maxLength={10}
                  placeholder="10-digit student mobile number"
                  {...register('contactNo')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.contactNo && <span className="text-xs text-red-500">{errors.contactNo.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">APAAR ID (12-Digit, Optional)</label>
                <input
                  type="text"
                  maxLength={12}
                  placeholder="Government APAAR portal ID"
                  {...register('apaarId')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.apaarId && <span className="text-xs text-red-500">{errors.apaarId.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Aadhar Number (12-Digit, Optional)</label>
                <input
                  type="text"
                  maxLength={12}
                  placeholder="Student Aadhaar card number"
                  {...register('aadharNo')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.aadharNo && <span className="text-xs text-red-500">{errors.aadharNo.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">PAN Number (Optional)</label>
                <input
                  type="text"
                  placeholder="Permanent Account Number"
                  {...register('panNumber')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.panNumber && <span className="text-xs text-red-500">{errors.panNumber.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Nationality</label>
                <input
                  type="text"
                  {...register('nationality')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
              </div>
            </div>
          </div>

          {/* Section 2: Class Details */}
          <div className="rounded-card border border-gray-200 bg-white p-6 shadow-flat">
            <h3 className="mb-4 text-sm font-bold text-navy-900 border-b border-gray-100 pb-2 uppercase tracking-wider">
              2. Academic Class Parameters
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-gray-700">Class *</label>
                <select
                  {...register('class')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                >
                  {['Nursery', 'LKG', 'UKG', '1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th', '9th', '10th', '11th', '12th'].map((cls) => (
                    <option key={cls} value={cls}>{cls}</option>
                  ))}
                </select>
                {errors.class && <span className="text-xs text-red-500">{errors.class.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Section *</label>
                <select
                  {...register('section')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                >
                  {['A', 'B', 'C', 'D'].map((sec) => (
                    <option key={sec} value={sec}>{sec}</option>
                  ))}
                </select>
                {errors.section && <span className="text-xs text-red-500">{errors.section.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Roll Number (Optional)</label>
                <input
                  type="text"
                  placeholder="Optional roll number"
                  {...register('rollNo')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.rollNo && <span className="text-xs text-red-500">{errors.rollNo.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Academic Year * (YYYY-YYYY)</label>
                <input
                  type="text"
                  placeholder="e.g. 2026-2027"
                  {...register('academicYear')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.academicYear && <span className="text-xs text-red-500">{errors.academicYear.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Admission Date *</label>
                <input
                  type="date"
                  {...register('admissionDate')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.admissionDate && <span className="text-xs text-red-500">{errors.admissionDate.message}</span>}
              </div>
            </div>
          </div>

          {/* Section 3: Parents details */}
          <div className="rounded-card border border-gray-200 bg-white p-6 shadow-flat">
            <h3 className="mb-4 text-sm font-bold text-navy-900 border-b border-gray-100 pb-2 uppercase tracking-wider">
              3. Parent / Guardian Details
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-gray-700">Father's Name *</label>
                <input
                  type="text"
                  {...register('fatherName')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.fatherName && <span className="text-xs text-red-500">{errors.fatherName.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Father's Occupation</label>
                <input
                  type="text"
                  {...register('fatherOccupation')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Father's Phone Number *</label>
                <input
                  type="text"
                  maxLength={10}
                  {...register('fatherPhone')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.fatherPhone && <span className="text-xs text-red-500">{errors.fatherPhone.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Father's Educational Qualification</label>
                <input
                  type="text"
                  placeholder="e.g. Graduate, Post Graduate"
                  {...register('fatherQualification')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
              </div>
              <div className="border-t border-gray-100 my-2 sm:hidden col-span-1" />
              <div>
                <label className="block text-xs font-semibold text-gray-700">Mother's Name *</label>
                <input
                  type="text"
                  {...register('motherName')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.motherName && <span className="text-xs text-red-500">{errors.motherName.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Mother's Occupation</label>
                <input
                  type="text"
                  {...register('motherOccupation')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Mother's Phone Number (Optional)</label>
                <input
                  type="text"
                  maxLength={10}
                  {...register('motherPhone')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.motherPhone && <span className="text-xs text-red-500">{errors.motherPhone.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Mother's Educational Qualification</label>
                <input
                  type="text"
                  placeholder="e.g. Graduate"
                  {...register('motherQualification')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
              </div>
              <div className="border-t border-gray-100 my-2 sm:hidden col-span-1" />
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-gray-700">Guardian Name (Optional)</label>
                <input
                  type="text"
                  placeholder="If living with a guardian different from parents"
                  {...register('guardianName')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-gray-700">Parents Office Address</label>
                <input
                  type="text"
                  placeholder="Complete office or workspace address"
                  {...register('officeAddress')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-gray-700">Communication Email Address</label>
                <input
                  type="text"
                  placeholder="e.g. parent@email.com"
                  {...register('email')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.email && <span className="text-xs text-red-500">{errors.email.message}</span>}
              </div>
            </div>
          </div>

          {/* Section 4: Address Details (Optional) */}
          <div className="rounded-card border border-gray-200 bg-white p-6 shadow-flat">
            <h3 className="mb-4 text-sm font-bold text-navy-900 border-b border-gray-100 pb-2 uppercase tracking-wider">
              4. Address Specifications (Optional)
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-gray-700">Current Street Address</label>
                <input
                  type="text"
                  {...register('address.current')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.address?.current && <span className="text-xs text-red-500">{errors.address.current.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">City</label>
                <input
                  type="text"
                  {...register('address.city')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.address?.city && <span className="text-xs text-red-500">{errors.address.city.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">State</label>
                <input
                  type="text"
                  {...register('address.state')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.address?.state && <span className="text-xs text-red-500">{errors.address.state.message}</span>}
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Pincode</label>
                <input
                  type="text"
                  maxLength={6}
                  {...register('address.pincode')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
                {errors.address?.pincode && <span className="text-xs text-red-500">{errors.address.pincode.message}</span>}
              </div>
            </div>
          </div>

          {/* Section 5: Sibling Details (Optional) */}
          <div className="rounded-card border border-gray-200 bg-white p-6 shadow-flat">
            <h3 className="mb-4 text-sm font-bold text-navy-900 border-b border-gray-100 pb-2 uppercase tracking-wider">
              5. Details about Siblings (Optional)
            </h3>
            <div className="space-y-4">
              <div className="border-b border-gray-100 pb-3">
                <p className="text-xs font-bold text-navy-900 uppercase tracking-wider mb-2">a) Brother Details</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700">Name of Brother</label>
                    <input
                      type="text"
                      {...register('siblings.brother.name')}
                      className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700">Class</label>
                    <input
                      type="text"
                      {...register('siblings.brother.class')}
                      className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700">School Name</label>
                    <input
                      type="text"
                      {...register('siblings.brother.school')}
                      className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                    />
                  </div>
                </div>
              </div>

              <div>
                <p className="text-xs font-bold text-navy-900 uppercase tracking-wider mb-2">b) Sister Details</p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700">Name of Sister</label>
                    <input
                      type="text"
                      {...register('siblings.sister.name')}
                      className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700">Class</label>
                    <input
                      type="text"
                      {...register('siblings.sister.class')}
                      className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700">School Name</label>
                    <input
                      type="text"
                      {...register('siblings.sister.school')}
                      className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Section 6: Previous School (Optional) */}
          <div className="rounded-card border border-gray-200 bg-white p-6 shadow-flat">
            <h3 className="mb-4 text-sm font-bold text-navy-900 border-b border-gray-100 pb-2 uppercase tracking-wider">
              6. Previous Academic History (Optional)
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-gray-700">School Name</label>
                <input
                  type="text"
                  {...register('previousSchool.name')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700">Transfer Certificate (TC) Number</label>
                <input
                  type="text"
                  {...register('previousSchool.tcNo')}
                  className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                />
              </div>
            </div>
          </div>

          {/* Section 7: Transport Details */}
          <div className="rounded-card border border-gray-200 bg-white p-6 shadow-flat">
            <h3 className="mb-4 text-sm font-bold text-navy-900 border-b border-gray-100 pb-2 uppercase tracking-wider">
              7. Transport Setup
            </h3>
            <div className="space-y-4">
              <div className="flex items-center gap-3">
                <input
                  id="usesTransport"
                  type="checkbox"
                  {...register('usesTransport')}
                  className="h-4.5 w-4.5 rounded-sm border-gray-300 text-navy-900 focus:ring-navy-900"
                />
                <label htmlFor="usesTransport" className="text-sm font-semibold text-gray-700 select-none">
                  Uses School Bus / Transportation Route
                </label>
              </div>

              {usesTransportState && (
                <div>
                  <label className="block text-xs font-semibold text-gray-700">Transport Route / Bus Number *</label>
                  <input
                    type="text"
                    placeholder="e.g. Route 4 (Saidpur-Gulaothi)"
                    {...register('transportRoute')}
                    className="mt-1 block w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:border-navy-900 focus:ring-1 focus:ring-navy-900"
                  />
                  {errors.transportRoute && <span className="text-xs text-red-500">{errors.transportRoute.message}</span>}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Right Column - Photo capturing widget */}
        <div className="space-y-6">
          <div className="sticky top-6">
            <PhotoCapture 
              onPhotoSelect={handlePhotoSelect} 
              initialPreviewUrl={initialData?.photo?.url || ''} 
            />
            
            <div className="mt-6 rounded-lg bg-navy-50 p-4 border border-navy-100 flex gap-3 text-navy-900">
              <ShieldAlert className="h-5 w-5 shrink-0 text-navy-900" />
              <div className="text-xs space-y-1">
                <p className="font-bold">Admission Note</p>
                <p className="text-gray-500">
                  Please ensure parent contact details are accurate. Student photo and address specifications are optional and can be added later.
                </p>
              </div>
            </div>

            <div className="mt-6 flex w-full">
              <button
                type="submit"
                disabled={isSubmitting}
                className="flex w-full items-center justify-center gap-2 rounded-lg bg-navy-900 py-3.5 text-sm font-bold text-white shadow-premium transition-colors hover:bg-navy-800 disabled:opacity-50"
              >
                <Save className="h-4.5 w-4.5" />
                {isSubmitting ? 'Submitting Details...' : initialData ? 'Save Changes' : 'Confirm Admission'}
                <ArrowRight className="h-4.5 w-4.5" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </form>
  );
};

export default AdmissionForm;
