const mongoose = require('mongoose');
const Student = require('../models/Student');
const FeePayment = require('../models/FeePayment');
const FeeRecord = require('../models/FeeRecord');
const MonthlyFee = require('../models/MonthlyFee');
const Attendance = require('../models/Attendance');
const Certificate = require('../models/Certificate');
const { uploadAndOptimize } = require('../utils/cloudinaryUpload');
const { decodeAndValidateBase64Image } = require('../utils/imageValidator');
const { generateStudentSerial } = require('../utils/serialNoGenerator');
const { invalidateDashboardCache } = require('./feeController');
const cloudinary = require('../config/cloudinary');
const asyncHandler = require('../utils/asyncHandler');

// Escape special regex characters to prevent ReDoS attacks
const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Normalize optional student residential address object
const normalizeAddressData = (rawAddress, fallback = { current: '', city: '', state: '', pincode: '' }) => {
  if (!rawAddress || typeof rawAddress !== 'object') {
    return fallback;
  }
  return {
    current: typeof rawAddress.current === 'string' ? rawAddress.current.trim() : '',
    city: typeof rawAddress.city === 'string' ? rawAddress.city.trim() : '',
    state: typeof rawAddress.state === 'string' ? rawAddress.state.trim() : '',
    pincode: typeof rawAddress.pincode === 'string' ? rawAddress.pincode.trim() : ''
  };
};

// @desc    Admit a new student
// @route   POST /api/students
// @access  Private
const admitStudent = asyncHandler(async (req, res) => {
  let fileBuffer;

  // Extract file from either multipart upload or camera base64 string (both validated by magic bytes)
  if (req.file) {
    fileBuffer = req.file.buffer;
  } else if (req.body.photoBase64) {
    fileBuffer = decodeAndValidateBase64Image(req.body.photoBase64);
  }

  // Photo is optional; upload to Cloudinary only when provided
  let photoUpload = { url: '', thumbnailUrl: '', publicId: '' };
  if (fileBuffer) {
    photoUpload = await uploadAndOptimize(fileBuffer, {
      folder: 'br-school/students',
      isStudentPhoto: true
    });
  }

  // Extract student attributes from request body
  // Support nested address string parse if sent as JSON string in multipart/form-data
  let addressData = req.body.address;
  if (typeof addressData === 'string') {
    const trimmed = addressData.trim();
    if (!trimmed) {
      addressData = {};
    } else {
      try {
        addressData = JSON.parse(trimmed);
      } catch (e) {
        res.status(400);
        throw new Error('Invalid address format');
      }
    }
  }
  addressData = normalizeAddressData(addressData);

  let previousSchoolData = req.body.previousSchool;
  if (typeof previousSchoolData === 'string') {
    try {
      previousSchoolData = JSON.parse(previousSchoolData);
    } catch (e) {
      previousSchoolData = {};
    }
  }

  let siblingsData = req.body.siblings;
  if (typeof siblingsData === 'string') {
    try {
      siblingsData = JSON.parse(siblingsData);
    } catch (e) {
      siblingsData = { brother: { name: '', class: '', school: '' }, sister: { name: '', class: '', school: '' } };
    }
  }

  const {
    firstName,
    lastName,
    dob,
    gender,
    bloodGroup,
    class: studentClass,
    section,
    rollNo,
    academicYear,
    admissionDate,
    fatherName,
    fatherOccupation,
    fatherPhone,
    motherName,
    motherOccupation,
    motherPhone,
    guardianName,
    contactNo,
    category,
    usesTransport,
    transportRoute,
    apaarId,
    aadharNo,
    panNumber,
    nationality,
    fatherQualification,
    motherQualification,
    officeAddress,
    email,
    tuitionFee,
    transportFee,
    serialNo: customSerialNo
  } = req.body;

  let finalSerialNo = (customSerialNo || '').trim();
  if (finalSerialNo) {
    const existingStudent = await Student.findOne({
      serialNo: new RegExp(`^${escapeRegex(finalSerialNo)}$`, 'i')
    });
    if (existingStudent) {
      res.status(400);
      throw new Error(`Serial number "${finalSerialNo}" already exists`);
    }
  } else {
    // Generate atomic serial number if not provided
    finalSerialNo = await generateStudentSerial(academicYear);
  }

  const isTransport = usesTransport === 'true' || usesTransport === true;
  const parsedTuition = tuitionFee !== undefined && tuitionFee !== '' ? Number(tuitionFee) : 0;
  const parsedTransport = transportFee !== undefined && transportFee !== '' ? Number(transportFee) : 0;
  if (!Number.isFinite(parsedTuition) || parsedTuition < 0 || !Number.isFinite(parsedTransport) || parsedTransport < 0) {
    res.status(400);
    throw new Error('Tuition fee and transport fee must be non-negative numbers');
  }
  const calculatedTotalFee = parsedTuition + (isTransport ? parsedTransport : 0);

  const student = await Student.create({
    serialNo: finalSerialNo,
    apaarId: apaarId || '',
    aadharNo: aadharNo || '',
    panNumber: panNumber || '',
    nationality: nationality || 'Indian',
    fatherQualification: fatherQualification || '',
    motherQualification: motherQualification || '',
    officeAddress: officeAddress || '',
    email: email || '',
    siblings: siblingsData || {
      brother: { name: '', class: '', school: '' },
      sister: { name: '', class: '', school: '' }
    },
    photo: {
      url: photoUpload.url,
      thumbnailUrl: photoUpload.thumbnailUrl,
      publicId: photoUpload.publicId
    },
    firstName,
    lastName: typeof lastName === 'string' ? lastName.trim() : '',
    dob,
    gender,
    bloodGroup: bloodGroup || '',
    class: studentClass,
    section,
    rollNo,
    academicYear,
    admissionDate: admissionDate || new Date(),
    fatherName,
    fatherOccupation: fatherOccupation || '',
    fatherPhone,
    motherName,
    motherOccupation: motherOccupation || '',
    motherPhone,
    guardianName: guardianName || '',
    address: addressData,
    contactNo,
    category: category || 'General',
    previousSchool: previousSchoolData || { name: '', tcNo: '' },
    usesTransport: isTransport,
    transportRoute: transportRoute || '',
    tuitionFee: parsedTuition,
    transportFee: parsedTransport,
    totalFee: calculatedTotalFee,
    isActive: true
  });

  // Invalidate in-memory dashboard metrics cache
  invalidateDashboardCache();

  res.status(201).json(student);
});

// @desc    Get filtered list of students
// @route   GET /api/students
// @access  Private
const getStudents = asyncHandler(async (req, res) => {
  const { className, section, search, page = 1, limit = 20 } = req.query;
  const query = { isActive: true, isRemoved: { $ne: true } };

  // Handle keyword search for name, serial number, roll number, father name, or full name
  if (typeof search === 'string' && search.trim()) {
    const safeSearch = escapeRegex(search.trim());
    const searchRegex = new RegExp(safeSearch, 'i');
    query.$or = [
      { firstName: searchRegex },
      { lastName: searchRegex },
      { serialNo: searchRegex },
      { rollNo: searchRegex },
      { fatherName: searchRegex },
      { contactNo: searchRegex },
      {
        $expr: {
          $regexMatch: {
            input: { $concat: ['$firstName', ' ', { $ifNull: ['$lastName', ''] }] },
            regex: safeSearch,
            options: 'i'
          }
        }
      }
    ];

    // If a class or section was explicitly specified alongside search, allow filter to narrow if both exist,
    // but if searching globally without matching class, let global search take priority
    if (typeof className === 'string' && className.trim()) {
      query.class = new RegExp(`^${escapeRegex(className.trim())}$`, 'i');
    }
    if (typeof section === 'string' && section.trim()) {
      query.section = new RegExp(`^${escapeRegex(section.trim())}$`, 'i');
    }
  } else {
    if (typeof className === 'string' && className.trim()) {
      query.class = new RegExp(`^${escapeRegex(className.trim())}$`, 'i');
    }
    if (typeof section === 'string' && section.trim()) {
      query.section = new RegExp(`^${escapeRegex(section.trim())}$`, 'i');
    }
  }

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(Math.max(1, parseInt(limit, 10) || 20), 1000);
  const skip = (pageNum - 1) * limitNum;

  const totalCount = await Student.countDocuments(query);
  const students = await Student.find(query)
    .sort({ serialNo: 1 })
    .skip(skip)
    .limit(limitNum);

  const totalPages = Math.ceil(totalCount / limitNum);

  res.status(200).json({
    students,
    totalCount,
    totalPages,
    currentPage: pageNum,
    limit: limitNum
  });
});

// @desc    Get single student details by ID
// @route   GET /api/students/:id
// @access  Private
const getStudentById = asyncHandler(async (req, res) => {
  const student = await Student.findById(req.params.id);

  if (!student) {
    res.status(404);
    throw new Error('Student record not found');
  }

  res.status(200).json(student);
});

// @desc    Update student details
// @route   PUT /api/students/:id
// @access  Private
const updateStudent = asyncHandler(async (req, res) => {
  const student = await Student.findById(req.params.id);

  if (!student) {
    res.status(404);
    throw new Error('Student record not found');
  }

  let photoUpdate = student.photo;

  // Process photo replace if a file or base64 data was supplied
  let fileBuffer;
  if (req.file) {
    fileBuffer = req.file.buffer;
  } else if (req.body.photoBase64) {
    fileBuffer = decodeAndValidateBase64Image(req.body.photoBase64);
  }

  if (fileBuffer) {
    // Delete old image from Cloudinary to maintain clean folder storage
    if (student.photo && student.photo.publicId) {
      await cloudinary.uploader.destroy(student.photo.publicId).catch((err) => {
        console.error('Failed to clean up old image asset from Cloudinary:', err);
      });
    }

    // Upload new optimized copy
    const newPhoto = await uploadAndOptimize(fileBuffer, {
      folder: 'br-school/students',
      isStudentPhoto: true
    });

    photoUpdate = {
      url: newPhoto.url,
      thumbnailUrl: newPhoto.thumbnailUrl,
      publicId: newPhoto.publicId
    };
  }

  // Extract payload fields
  let addressData = req.body.address;
  if (typeof addressData === 'string') {
    const trimmed = addressData.trim();
    if (!trimmed) {
      addressData = {};
    } else {
      try {
        addressData = JSON.parse(trimmed);
      } catch (e) {
        res.status(400);
        throw new Error('Invalid address format');
      }
    }
  }
  const normalizedAddress = addressData !== undefined
    ? normalizeAddressData(addressData, student.address)
    : student.address;

  let previousSchoolData = req.body.previousSchool;
  if (typeof previousSchoolData === 'string') {
    try {
      previousSchoolData = JSON.parse(previousSchoolData);
    } catch (e) {
      previousSchoolData = {};
    }
  }

  let siblingsData = req.body.siblings;
  if (typeof siblingsData === 'string') {
    try {
      siblingsData = JSON.parse(siblingsData);
    } catch (e) {
      siblingsData = null;
    }
  }

  const isTransport = req.body.usesTransport !== undefined
    ? (req.body.usesTransport === 'true' || req.body.usesTransport === true)
    : student.usesTransport;
  const tuition = req.body.tuitionFee !== undefined && req.body.tuitionFee !== ''
    ? Number(req.body.tuitionFee)
    : (student.tuitionFee ?? 0);
  const transport = req.body.transportFee !== undefined && req.body.transportFee !== ''
    ? Number(req.body.transportFee)
    : (student.transportFee ?? 0);
  if (!Number.isFinite(tuition) || tuition < 0 || !Number.isFinite(transport) || transport < 0) {
    res.status(400);
    throw new Error('Tuition fee and transport fee must be non-negative numbers');
  }
  let updatedSerialNo = student.serialNo;
  if (req.body.serialNo && req.body.serialNo.trim() !== student.serialNo) {
    const trimmedSerial = req.body.serialNo.trim();
    const existing = await Student.findOne({
      serialNo: new RegExp(`^${escapeRegex(trimmedSerial)}$`, 'i'),
      _id: { $ne: student._id }
    });
    if (existing) {
      res.status(400);
      throw new Error(`Serial number "${trimmedSerial}" already exists`);
    }
    updatedSerialNo = trimmedSerial;
  }

  const total = tuition + (isTransport ? transport : 0);

  const fieldsToUpdate = {
    serialNo: updatedSerialNo,
    apaarId: req.body.apaarId !== undefined ? req.body.apaarId : student.apaarId,
    aadharNo: req.body.aadharNo !== undefined ? req.body.aadharNo : student.aadharNo,
    panNumber: req.body.panNumber !== undefined ? req.body.panNumber : student.panNumber,
    nationality: req.body.nationality !== undefined ? req.body.nationality : student.nationality,
    fatherQualification: req.body.fatherQualification !== undefined ? req.body.fatherQualification : student.fatherQualification,
    motherQualification: req.body.motherQualification !== undefined ? req.body.motherQualification : student.motherQualification,
    officeAddress: req.body.officeAddress !== undefined ? req.body.officeAddress : student.officeAddress,
    email: req.body.email !== undefined ? req.body.email : student.email,
    siblings: siblingsData || student.siblings,
    firstName: req.body.firstName || student.firstName,
    lastName: req.body.lastName !== undefined ? String(req.body.lastName).trim() : student.lastName,
    dob: req.body.dob || student.dob,
    gender: req.body.gender || student.gender,
    bloodGroup: req.body.bloodGroup !== undefined ? req.body.bloodGroup : student.bloodGroup,
    class: req.body.class || student.class,
    section: req.body.section || student.section,
    rollNo: req.body.rollNo || student.rollNo,
    academicYear: req.body.academicYear || student.academicYear,
    admissionDate: req.body.admissionDate || student.admissionDate,
    fatherName: req.body.fatherName || student.fatherName,
    fatherOccupation: req.body.fatherOccupation !== undefined ? req.body.fatherOccupation : student.fatherOccupation,
    fatherPhone: req.body.fatherPhone || student.fatherPhone,
    motherName: req.body.motherName || student.motherName,
    motherOccupation: req.body.motherOccupation !== undefined ? req.body.motherOccupation : student.motherOccupation,
    motherPhone: req.body.motherPhone || student.motherPhone,
    guardianName: req.body.guardianName !== undefined ? req.body.guardianName : student.guardianName,
    address: normalizedAddress,
    contactNo: req.body.contactNo || student.contactNo,
    category: req.body.category || student.category,
    previousSchool: previousSchoolData || student.previousSchool,
    usesTransport: isTransport,
    transportRoute: req.body.transportRoute !== undefined ? req.body.transportRoute : student.transportRoute,
    tuitionFee: tuition,
    transportFee: transport,
    totalFee: total,
    photo: photoUpdate
  };

  const updatedStudent = await Student.findByIdAndUpdate(
    req.params.id,
    fieldsToUpdate,
    { new: true, runValidators: true }
  );

  const classChanged = req.body.class !== undefined && req.body.class !== student.class;
  const sectionChanged = req.body.section !== undefined && req.body.section !== student.section;
  const transportChanged =
    (req.body.usesTransport !== undefined && isTransport !== student.usesTransport) ||
    (req.body.transportFee !== undefined && transport !== (student.transportFee ?? 0));

  if (classChanged || sectionChanged) {
    // 1. Cascade update class and section in Attendance records
    await Attendance.updateMany(
      { student: student._id, type: 'student' },
      { $set: { class: fieldsToUpdate.class, section: fieldsToUpdate.section } }
    );
  }

  if (classChanged || sectionChanged || transportChanged) {
    // 2. Scope FeeRecord updates strictly to the student's current academic session
    const currentAcademicYear = updatedStudent.academicYear || student.academicYear;
    const feeRecords = await FeeRecord.find({
      student: student._id,
      ...(currentAcademicYear ? { academicYear: currentAcademicYear } : {})
    });

    for (const record of feeRecords) {
      record.class = fieldsToUpdate.class;
      record.section = fieldsToUpdate.section;

      if ((Number(record.amountPaid) || 0) === 0 && (Number(record.compensationAmount) || 0) === 0 && (Number(record.carriedForwardTo?.amount) || 0) === 0) {
        let targetTuition = record.tuitionFee || 0;
        if (classChanged) {
          const feeConfig = await MonthlyFee.findOne({
            class: fieldsToUpdate.class,
            academicYear: record.academicYear,
            monthIndex: record.monthIndex
          }) || await MonthlyFee.findOne({
            class: fieldsToUpdate.class,
            month: record.month,
            year: record.year
          });
          targetTuition = feeConfig ? feeConfig.amountDue : targetTuition;
        }

        const nextTransport = fieldsToUpdate.usesTransport ? (fieldsToUpdate.transportFee || 0) : 0;
        const other = record.otherFee || 0;
        const carried = record.carriedForwardFrom?.amount || 0;

        record.tuitionFee = targetTuition;
        record.transportFee = nextTransport;
        record.amountDue = targetTuition + nextTransport + other + carried;
      }
      await record.save();
    }
  }

  invalidateDashboardCache();

  res.status(200).json(updatedStudent);
});

// @desc    Delete (or deactivate) a student record
// @route   DELETE /api/students/:id
// @access  Private
const deleteStudent = asyncHandler(async (req, res) => {
  const student = await Student.findById(req.params.id);

  if (!student) {
    res.status(404);
    throw new Error('Student record not found');
  }

  // Delete Cloudinary assets to save subscription space
  if (student.photo && student.photo.publicId) {
    await cloudinary.uploader.destroy(student.photo.publicId).catch((err) => {
      console.error('Cloudinary cleanup failure:', err);
    });
  }

  // Cascade delete all associated student records to prevent orphaned documents
  await Promise.all([
    FeePayment.deleteMany({ student: student._id }).catch((err) => {
      console.error('Failed to cascade delete fee payments for student:', err);
    }),
    FeeRecord.deleteMany({ student: student._id }).catch((err) => {
      console.error('Failed to cascade delete fee records for student:', err);
    }),
    Attendance.deleteMany({ student: student._id, type: 'student' }).catch((err) => {
      console.error('Failed to cascade delete attendance records for student:', err);
    }),
    Certificate.deleteMany({ student: student._id }).catch((err) => {
      console.error('Failed to cascade delete certificates for student:', err);
    })
  ]);

  await student.deleteOne();
  invalidateDashboardCache();
  res.status(200).json({ success: true, message: 'Student record, associated fee records, attendance, certificates, and photo asset deleted successfully' });
});

// @desc    Soft-remove a student (mark as removed with reason)
// @route   PUT /api/students/:id/remove
// @access  Private
const removeStudent = asyncHandler(async (req, res) => {
  const student = await Student.findById(req.params.id);

  if (!student) {
    res.status(404);
    throw new Error('Student record not found');
  }

  const { reason } = req.body;
  if (typeof reason !== 'string' || !reason.trim()) {
    res.status(400);
    throw new Error('Please provide a reason for removing this student');
  }

  const updatedStudent = await Student.findByIdAndUpdate(
    req.params.id,
    {
      isRemoved: true,
      isActive: false,
      removalReason: reason.trim(),
      removedAt: new Date()
    },
    { new: true, runValidators: true }
  );

  // Invalidate in-memory dashboard metrics cache
  invalidateDashboardCache();

  res.status(200).json({ success: true, message: 'Student has been removed successfully', student: updatedStudent });
});

// @desc    Get list of removed students
// @route   GET /api/students/removed
// @access  Private
const getRemovedStudents = asyncHandler(async (req, res) => {
  const { className, section, search, page = 1, limit = 50 } = req.query;
  const query = { isRemoved: true };

  if (typeof className === 'string' && className.trim()) {
    query.class = className.trim();
  }
  if (typeof section === 'string' && section.trim()) {
    query.section = section.trim();
  }

  if (typeof search === 'string' && search.trim()) {
    const safeSearch = escapeRegex(search.trim());
    const searchRegex = new RegExp(safeSearch, 'i');
    query.$or = [
      { firstName: searchRegex },
      { lastName: searchRegex },
      { serialNo: searchRegex },
      { rollNo: searchRegex },
      {
        $expr: {
          $regexMatch: {
            input: { $concat: ['$firstName', ' ', { $ifNull: ['$lastName', ''] }] },
            regex: safeSearch,
            options: 'i'
          }
        }
      }
    ];
  }

  const pageNum = Math.max(1, parseInt(page, 10) || 1);
  const limitNum = Math.min(Math.max(1, parseInt(limit, 10) || 50), 500);
  const skip = (pageNum - 1) * limitNum;

  const totalCount = await Student.countDocuments(query);
  const students = await Student.find(query)
    .sort({ removedAt: -1 })
    .skip(skip)
    .limit(limitNum);

  res.status(200).json({
    students,
    totalCount,
    totalPages: Math.ceil(totalCount / limitNum),
    currentPage: pageNum
  });
});

// @desc    Restore a removed student back to active
// @route   PUT /api/students/:id/restore
// @access  Private
const restoreStudent = asyncHandler(async (req, res) => {
  const student = await Student.findById(req.params.id);

  if (!student) {
    res.status(404);
    throw new Error('Student record not found');
  }

  if (!student.isRemoved) {
    res.status(400);
    throw new Error('This student is not in the removed list');
  }

  const updatedStudent = await Student.findByIdAndUpdate(
    req.params.id,
    {
      isRemoved: false,
      isActive: true,
      removalReason: '',
      $unset: { removedAt: 1 }
    },
    { new: true, runValidators: true }
  );

  // Invalidate in-memory dashboard metrics cache
  invalidateDashboardCache();

  res.status(200).json({ success: true, message: 'Student has been restored successfully', student: updatedStudent });
});

// @desc    Mark a student as failed / detained for class promotion
// @route   PUT /api/students/:id/fail
// @access  Private (Admin)
const failStudent = asyncHandler(async (req, res) => {
  const { reason, marks } = req.body;

  const student = await Student.findById(req.params.id);
  if (!student) {
    res.status(404);
    throw new Error('Student not found');
  }

  student.promotionStatus = 'Failed';
  student.failReason = reason || 'Academic performance';
  student.failMarks = marks || '';
  
  await student.save();

  res.status(200).json({
    success: true,
    message: `${student.firstName} ${student.lastName} has been flagged as failed/detained.`,
    student
  });
});

// @desc    Check if a student serial number is already taken
// @route   GET /api/students/check-serial
// @access  Private
const checkSerialNo = asyncHandler(async (req, res) => {
  const { serialNo, excludeId } = req.query;
  if (typeof serialNo !== 'string' || !serialNo.trim()) {
    return res.status(200).json({ exists: false, message: 'Serial number is empty' });
  }

  const safeSerial = escapeRegex(serialNo.trim());
  const query = {
    serialNo: new RegExp(`^${safeSerial}$`, 'i')
  };

  if (excludeId && mongoose.Types.ObjectId.isValid(excludeId)) {
    query._id = { $ne: excludeId };
  }

  const student = await Student.findOne(query).select('serialNo firstName lastName class');
  if (student) {
    return res.status(200).json({
      exists: true,
      message: 'Serial number already exists',
      student: {
        firstName: student.firstName,
        lastName: student.lastName,
        class: student.class
      }
    });
  }

  return res.status(200).json({ exists: false, message: 'Serial number is available' });
});

// @desc    Generate a new unique student serial number preview
// @route   GET /api/students/generate-serial
// @access  Private
const getGeneratedSerialNo = asyncHandler(async (req, res) => {
  const { academicYear } = req.query;
  const serialNo = await generateStudentSerial(academicYear);
  res.status(200).json({ serialNo });
});

// @desc    Get the last used student serial number along with student name and class
// @route   GET /api/students/last-serial
// @access  Private
const getLastSerialNo = asyncHandler(async (req, res) => {
  const lastStudent = await Student.findOne({ serialNo: { $exists: true, $ne: '' } })
    .sort({ createdAt: -1 })
    .select('serialNo firstName lastName class section')
    .lean();

  res.status(200).json({
    lastStudent: lastStudent || null
  });
});

module.exports = {
  admitStudent,
  getStudents,
  getStudentById,
  updateStudent,
  deleteStudent,
  removeStudent,
  getRemovedStudents,
  restoreStudent,
  failStudent,
  checkSerialNo,
  getGeneratedSerialNo,
  getLastSerialNo
};
